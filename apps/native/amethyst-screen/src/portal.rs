use std::{collections::HashMap, os::fd::OwnedFd, time::Duration};

use anyhow::{Context, Result, bail};
use zbus::{
    Connection, MatchRule, MessageStream,
    export::futures_core::Stream,
    message::Type,
    zvariant::{OwnedObjectPath, OwnedValue, Value},
};

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const DESKTOP: &str = "/org/freedesktop/portal/desktop";
const SCREEN_CAST: &str = "org.freedesktop.portal.ScreenCast";
const REQUEST: &str = "org.freedesktop.portal.Request";
const TIMEOUT: Duration = Duration::from_secs(45);

type Options<'a> = HashMap<&'static str, Value<'a>>;
type Response = HashMap<String, OwnedValue>;

#[derive(Clone, Debug)]
pub struct ScreenStream {
    pub node_id: u32,
}

pub struct PortalGrant {
    _conn: Connection,
    _session: OwnedObjectPath,
    pub streams: Vec<ScreenStream>,
    pub restore_token: Option<String>,
    pub pw_fd: OwnedFd,
}

fn next_token(prefix: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("amethyst_{prefix}_{:x}", nanos ^ (std::process::id() as u128))
}

fn request_path(conn: &Connection, token: &str) -> Result<OwnedObjectPath> {
    let unique = conn.unique_name().context("D-Bus connection has no unique name")?;
    let sender = unique.as_str().trim_start_matches(':').replace('.', "_");
    Ok(OwnedObjectPath::try_from(format!("/org/freedesktop/portal/desktop/request/{sender}/{token}"))?)
}

async fn call_portal(
    conn: &Connection,
    method: &str,
    body: &(impl serde::Serialize + zbus::zvariant::Type),
    tok: &str,
) -> Result<Response> {
    let req = request_path(conn, tok)?;
    let rule = MatchRule::builder()
        .msg_type(Type::Signal)
        .sender(PORTAL)?
        .interface(REQUEST)?
        .member("Response")?
        .path(req.as_str())?
        .build();
    let mut stream = MessageStream::for_match_rule(rule, conn, Some(1)).await?;
    conn.call_method(Some(PORTAL), DESKTOP, Some(SCREEN_CAST), method, body)
        .await?;

    let msg = tokio::time::timeout(TIMEOUT, std::future::poll_fn(|cx| std::pin::Pin::new(&mut stream).poll_next(cx)))
        .await
        .context("ScreenCast portal timed out")?
        .context("Portal signal stream closed")??;
    let (code, results): (u32, Response) = msg.body().deserialize()?;
    if code != 0 {
        bail!("ScreenCast {method} rejected (code {code})");
    }
    Ok(results)
}

pub async fn open_screencast(restore_token: Option<&str>) -> Result<PortalGrant> {
    let conn = Connection::session().await.context("Failed to connect to session D-Bus")?;

    let sess_tok = next_token("s");
    let create_tok = next_token("c");
    let mut create_opts: Options = HashMap::new();
    create_opts.insert("handle_token", Value::from(create_tok.as_str()));
    create_opts.insert("session_handle_token", Value::from(sess_tok.as_str()));
    let created = call_portal(&conn, "CreateSession", &(create_opts,), &create_tok).await?;
    let session_str: String = created
        .get("session_handle")
        .and_then(|v| String::try_from(v.clone()).ok())
        .context("Missing session_handle from CreateSession")?;
    let session = OwnedObjectPath::try_from(session_str)?;

    let sel_tok = next_token("sel");
    let mut sel_opts: Options = HashMap::new();
    sel_opts.insert("handle_token", Value::from(sel_tok.as_str()));
    sel_opts.insert("types", Value::from(1u32));
    sel_opts.insert("multiple", Value::from(true));
    sel_opts.insert("cursor_mode", Value::from(2u32));
    sel_opts.insert("persist_mode", Value::from(2u32));
    if let Some(tok) = restore_token.filter(|s| !s.is_empty()) {
        sel_opts.insert("restore_token", Value::from(tok));
    }
    call_portal(&conn, "SelectSources", &(&session, sel_opts), &sel_tok).await?;

    let start_tok = next_token("st");
    let mut start_opts: Options = HashMap::new();
    start_opts.insert("handle_token", Value::from(start_tok.as_str()));
    let started = call_portal(&conn, "Start", &(&session, "", start_opts), &start_tok).await?;

    let new_token = started
        .get("restore_token")
        .and_then(|v| String::try_from(v.clone()).ok())
        .filter(|s| !s.is_empty());

    let raw_streams: Vec<(u32, Response)> = started
        .get("streams")
        .and_then(|v| Vec::<(u32, Response)>::try_from(v.clone()).ok())
        .unwrap_or_default();
    let streams: Vec<ScreenStream> = raw_streams
        .into_iter()
        .filter(|(id, _)| *id != 0 && *id != u32::MAX)
        .map(|(node_id, _)| ScreenStream { node_id })
        .collect();
    if streams.is_empty() {
        bail!("No PipeWire streams returned by ScreenCast portal");
    }

    let empty_opts: Options = HashMap::new();
    let fd_reply = conn
        .call_method(Some(PORTAL), DESKTOP, Some(SCREEN_CAST), "OpenPipeWireRemote", &(&session, empty_opts))
        .await?;
    let zfd: zbus::zvariant::OwnedFd = fd_reply.body().deserialize()?;
    let pw_fd: OwnedFd = zfd.into();

    Ok(PortalGrant {
        _conn: conn,
        _session: session,
        streams,
        restore_token: new_token,
        pw_fd,
    })
}

