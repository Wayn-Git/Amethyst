//! Native Amethyst P2P & relay QUIC tunnel built on `iroh`.
//!
//! Strictly isolated from external link protocols via Amethyst-only ALPNs,
//! pairing labels, URI scheme, and state directory (`$AMETHYST_HOME/link`).

pub mod jni;

use std::{
    collections::{HashMap, HashSet},
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, bail};
use data_encoding::BASE64URL_NOPAD;
use hmac::{Hmac, KeyInit, Mac};
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayMode, SecretKey,
    endpoint::{Connection, QuicTransportConfig, VarInt, presets},
};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional_with_sizes},
    net::{TcpListener, TcpStream},
    sync::{RwLock, watch},
};

/// Wire ALPN for authorized Amethyst HTTP/WebSocket tunnel sessions.
pub const ALPN_TUNNEL: &[u8] = b"amethyst/0";
/// Wire ALPN for off-LAN pairing ceremony.
pub const ALPN_PAIR: &[u8] = b"amethyst-pair/0";
/// Isolated pairing URI scheme/host (distinct from `amethyst://pair` LAN links).
pub const PAIR_URI_PREFIX: &str = "amethyst-link://pair";
/// Domain-separation label for pairing HMAC proofs.
pub const PAIR_PROOF_LABEL: &[u8] = b"amethyst-pair-v0";
/// Domain-separation label for 6-digit SAS derivation.
pub const PAIR_SAS_LABEL: &[u8] = b"amethyst-sas-v0";

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PeersFile {
    #[serde(default)]
    pub peers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairingFile {
    pub secret_b64: String,
    pub expires_at: u64,
    #[serde(default)]
    pub host_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LinkStatus {
    pub running: bool,
    pub connected: bool,
    pub endpoint_id: String,
    #[serde(default)]
    pub pc_endpoint_id: String,
    pub path: String,
    pub rtt_ms: i64,
    pub port: u16,
    #[serde(default)]
    pub alpn: String,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub connected_peers: Vec<PeerTelemetry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerTelemetry {
    pub endpoint_id: String,
    pub path: String,
    pub rtt_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairUriInfo {
    pub endpoint_id: EndpointId,
    pub secret_b64: String,
    pub host_name: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct PairClaimRequest {
    endpoint_id: String,
    device_label: String,
    nonce_b64: String,
    proof_b64: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct PairClaimResponse {
    ok: bool,
    #[serde(default)]
    sas_code: String,
    #[serde(default)]
    bundle: Option<serde_json::Value>,
    #[serde(default)]
    error: Option<String>,
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Load or generate a persistent `iroh::SecretKey` inside `data_dir/secret.key`.
pub fn load_or_create_secret_key(data_dir: &Path) -> Result<SecretKey> {
    fs::create_dir_all(data_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700));
    }

    let key_path = data_dir.join("secret.key");
    if key_path.is_file() {
        let raw = fs::read(&key_path).context("read secret.key")?;
        if raw.len() == 32 {
            let mut bytes = [0u8; 32];
            bytes.copy_from_slice(&raw);
            return Ok(SecretKey::from_bytes(&bytes));
        }
        let text = String::from_utf8_lossy(&raw);
        let trimmed = text.trim();
        if let Ok(decoded) = BASE64URL_NOPAD.decode(trimmed.as_bytes())
            && decoded.len() == 32
        {
            let mut bytes = [0u8; 32];
            bytes.copy_from_slice(&decoded);
            return Ok(SecretKey::from_bytes(&bytes));
        }
        bail!("corrupt secret.key in {}", key_path.display());
    }

    let mut raw = [0u8; 32];
    rand::rng().fill_bytes(&mut raw);
    let key = SecretKey::from_bytes(&raw);
    fs::write(&key_path, key.to_bytes()).context("write secret.key")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&key_path, fs::Permissions::from_mode(0o600));
    }
    Ok(key)
}

const TUNNEL_COPY_BUF_BYTES: usize = 64 * 1024;

/// Low-latency QUIC transport configuration tuned for interactive Amethyst tunnels.
fn amethyst_transport_config() -> Result<QuicTransportConfig> {
    let idle = Duration::from_secs(30)
        .try_into()
        .context("convert max idle timeout")?;
    Ok(QuicTransportConfig::builder()
        .initial_rtt(Duration::from_millis(50))
        .keep_alive_interval(Duration::from_secs(4))
        .default_path_keep_alive_interval(Duration::from_secs(4))
        .max_idle_timeout(Some(idle))
        .stream_receive_window(VarInt::from_u32(4 * 1024 * 1024))
        .receive_window(VarInt::from_u32(16 * 1024 * 1024))
        .send_window(16 * 1024 * 1024)
        .max_concurrent_bidi_streams(VarInt::from_u32(512))
        .build())
}

/// Build an Amethyst-isolated `iroh::Endpoint` with `n0` relays and Pkarr/DNS lookup.
pub async fn build_endpoint(secret_key: SecretKey, alpns: Vec<Vec<u8>>) -> Result<Endpoint> {
    let transport_config = amethyst_transport_config()?;
    let endpoint = Endpoint::builder(presets::N0)
        .secret_key(secret_key)
        .alpns(alpns)
        .relay_mode(RelayMode::Default)
        .transport_config(transport_config)
        .bind()
        .await
        .context("bind iroh endpoint")?;
    Ok(endpoint)
}

/// Format an isolated `amethyst-link://pair?v=0&...` URI.
pub fn format_pair_uri(endpoint_id: &EndpointId, secret_b64: &str, host_name: &str) -> String {
    let clean_name: String = host_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.'))
        .take(48)
        .collect();
    let encoded_name = clean_name.replace(' ', "%20");
    format!("{PAIR_URI_PREFIX}?v=0&id={endpoint_id}&s={secret_b64}&n={encoded_name}")
}

/// Parse and strictly validate an `amethyst-link://pair?v=0&...` URI.
pub fn parse_pair_uri(uri: &str) -> Result<PairUriInfo> {
    let trimmed = uri.trim();
    if trimmed.starts_with("nectarlink://") {
        bail!("legacy link scheme rejected");
    }
    let Some(rest) = trimmed.strip_prefix("amethyst-link://pair?") else {
        bail!("expected amethyst-link://pair?v=0 URI");
    };
    let mut version = None;
    let mut id_raw = None;
    let mut secret_b64 = None;
    let mut host_name = String::new();
    for pair in rest.split('&') {
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        match k {
            "v" => version = Some(v),
            "id" => id_raw = Some(v),
            "s" => secret_b64 = Some(v),
            "n" => host_name = v.replace("%20", " "),
            _ => {}
        }
    }
    if version != Some("0") {
        bail!("unsupported amethyst-link pairing version");
    }
    let endpoint_id: EndpointId = id_raw
        .context("missing id")?
        .parse()
        .context("invalid endpoint id")?;
    let secret = secret_b64.context("missing secret")?.to_string();
    let decoded = BASE64URL_NOPAD
        .decode(secret.as_bytes())
        .context("invalid base64url secret")?;
    if decoded.len() < 16 {
        bail!("pairing secret too short");
    }
    Ok(PairUriInfo {
        endpoint_id,
        secret_b64: secret,
        host_name,
    })
}

/// Compute domain-separated HMAC proof binding secret, peer EndpointId, and nonce.
pub fn compute_pair_proof(secret_b64: &str, endpoint_id: &str, nonce_b64: &str) -> Result<String> {
    let key = BASE64URL_NOPAD
        .decode(secret_b64.as_bytes())
        .context("decode pairing secret")?;
    let mut mac = <HmacSha256 as KeyInit>::new_from_slice(&key).context("hmac init")?;
    mac.update(PAIR_PROOF_LABEL);
    mac.update(b"\0");
    mac.update(endpoint_id.as_bytes());
    mac.update(b"\0");
    mac.update(nonce_b64.as_bytes());
    Ok(BASE64URL_NOPAD.encode(&mac.finalize().into_bytes()))
}

/// Verify pairing proof in constant time.
pub fn verify_pair_proof(
    secret_b64: &str,
    endpoint_id: &str,
    nonce_b64: &str,
    proof_b64: &str,
) -> Result<bool> {
    let key = BASE64URL_NOPAD
        .decode(secret_b64.as_bytes())
        .context("decode pairing secret")?;
    let provided = BASE64URL_NOPAD
        .decode(proof_b64.as_bytes())
        .context("decode proof")?;
    let mut mac = <HmacSha256 as KeyInit>::new_from_slice(&key).context("hmac init")?;
    mac.update(PAIR_PROOF_LABEL);
    mac.update(b"\0");
    mac.update(endpoint_id.as_bytes());
    mac.update(b"\0");
    mac.update(nonce_b64.as_bytes());
    Ok(mac.verify_slice(&provided).is_ok())
}

/// Derive deterministic 6-digit SAS code from pairing secret and both endpoint IDs.
pub fn derive_sas_code(secret_b64: &str, pc_id: &str, phone_id: &str) -> Result<String> {
    let key = BASE64URL_NOPAD
        .decode(secret_b64.as_bytes())
        .context("decode pairing secret")?;
    let mut mac = <HmacSha256 as KeyInit>::new_from_slice(&key).context("hmac init")?;
    mac.update(PAIR_SAS_LABEL);
    mac.update(b"\0");
    mac.update(pc_id.as_bytes());
    mac.update(b"\0");
    mac.update(phone_id.as_bytes());
    let digest = mac.finalize().into_bytes();
    let num = u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) % 1_000_000;
    Ok(format!("{num:06}"))
}

fn load_peers_file(path: &Path) -> HashSet<EndpointId> {
    let Ok(raw) = fs::read_to_string(path) else {
        return HashSet::new();
    };
    let Ok(parsed) = serde_json::from_str::<PeersFile>(&raw) else {
        return HashSet::new();
    };
    parsed
        .peers
        .into_iter()
        .filter_map(|p| p.trim().parse::<EndpointId>().ok())
        .collect()
}

fn path_metrics(conn: &Connection) -> (String, i64) {
    let mut selected_path = "connecting".to_string();
    let mut rtt_ms = -1_i64;
    for p in &conn.paths() {
        if p.is_selected() {
            selected_path = if p.is_ip() {
                "direct".to_string()
            } else if p.is_relay() {
                "relay".to_string()
            } else {
                "unknown".to_string()
            };
            rtt_ms = p.stats().rtt.as_millis() as i64;
            break;
        }
    }
    (selected_path, rtt_ms)
}

async fn forward_tcp_quic(
    mut tcp: TcpStream,
    send: iroh::endpoint::SendStream,
    recv: iroh::endpoint::RecvStream,
) {
    let _ = tcp.set_nodelay(true);
    let mut quic_rw = tokio::io::join(recv, send);
    let _ = copy_bidirectional_with_sizes(&mut tcp, &mut quic_rw, TUNNEL_COPY_BUF_BYTES, TUNNEL_COPY_BUF_BYTES).await;
}

async fn relay_stream_to_tcp(
    mut send: iroh::endpoint::SendStream,
    recv: iroh::endpoint::RecvStream,
    target: SocketAddr,
) {
    let Ok(tcp) = TcpStream::connect(target).await else {
        let _ = send.finish();
        return;
    };
    forward_tcp_quic(tcp, send, recv).await;
}

/// Wait for `endpoint` to learn its relay/direct state and serve authorized tunnels.
pub async fn serve(
    data_dir: PathBuf,
    target: SocketAddr,
    http_api_port: Option<u16>,
    mut shutdown: watch::Receiver<bool>,
) -> Result<()> {
    let secret = load_or_create_secret_key(&data_dir)?;
    let endpoint = build_endpoint(secret, vec![ALPN_TUNNEL.to_vec(), ALPN_PAIR.to_vec()]).await?;
    let _ = tokio::time::timeout(Duration::from_secs(4), endpoint.online()).await;
    let endpoint_id = endpoint.id();
    let peers_path = data_dir.join("peers.json");
    let pairing_path = data_dir.join("pairing.json");
    let status_path = data_dir.join("status.json");

    let initial_peers = load_peers_file(&peers_path);
    let peers = Arc::new(RwLock::new(initial_peers));
    let active_conns: Arc<Mutex<HashMap<EndpointId, Vec<Connection>>>> =
        Arc::new(Mutex::new(HashMap::new()));

    // Write initial status immediately so the Python wrapper can read our EndpointId.
    let write_status = |online: bool, conns: &HashMap<EndpointId, Vec<Connection>>| {
        let mut telemetry = Vec::new();
        for (peer_id, list) in conns {
            if let Some(conn) = list.iter().find(|c| c.close_reason().is_none()) {
                let (path, rtt_ms) = path_metrics(conn);
                telemetry.push(PeerTelemetry {
                    endpoint_id: peer_id.to_string(),
                    path,
                    rtt_ms,
                });
            }
        }
        let status = LinkStatus {
            running: true,
            connected: !telemetry.is_empty(),
            endpoint_id: endpoint_id.to_string(),
            pc_endpoint_id: String::new(),
            path: telemetry
                .first()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| if online { "ready".into() } else { "starting".into() }),
            rtt_ms: telemetry.first().map(|t| t.rtt_ms).unwrap_or(-1),
            port: target.port(),
            alpn: String::from_utf8_lossy(ALPN_TUNNEL).to_string(),
            error: None,
            connected_peers: telemetry,
        };
        if let Ok(json) = serde_json::to_string_pretty(&status) {
            let tmp = status_path.with_extension("tmp");
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, &status_path);
            }
        }
    };

    write_status(false, &HashMap::new());

    // Background watcher: refreshes `peers.json`, closes revoked peer connections, and writes telemetry.
    let peers_watcher = peers.clone();
    let active_watcher = active_conns.clone();
    let peers_path_w = peers_path.clone();
    let status_path_w = status_path.clone();
    let endpoint_w = endpoint.clone();
    let mut shutdown_w = shutdown.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(750));
        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    let latest = load_peers_file(&peers_path_w);
                    {
                        let mut guard = peers_watcher.write().await;
                        *guard = latest.clone();
                    }
                    let mut active = active_watcher.lock().unwrap();
                    active.retain(|peer_id, list| {
                        list.retain(|c| c.close_reason().is_none());
                        if !latest.contains(peer_id) {
                            for c in list.drain(..) {
                                c.close(403u32.into(), b"revoked");
                            }
                            return false;
                        }
                        !list.is_empty()
                    });
                    let online = !endpoint_w.addr().relay_urls().collect::<Vec<_>>().is_empty();
                    let mut telemetry = Vec::new();
                    for (peer_id, list) in active.iter() {
                        if let Some(conn) = list.first() {
                            let (path, rtt_ms) = path_metrics(conn);
                            telemetry.push(PeerTelemetry {
                                endpoint_id: peer_id.to_string(),
                                path,
                                rtt_ms,
                            });
                        }
                    }
                    let status = LinkStatus {
                        running: true,
                        connected: !telemetry.is_empty(),
                        endpoint_id: endpoint_id.to_string(),
                        pc_endpoint_id: String::new(),
                        path: telemetry
                            .first()
                            .map(|t| t.path.clone())
                            .unwrap_or_else(|| if online { "ready".into() } else { "starting".into() }),
                        rtt_ms: telemetry.first().map(|t| t.rtt_ms).unwrap_or(-1),
                        port: target.port(),
                        alpn: String::from_utf8_lossy(ALPN_TUNNEL).to_string(),
                        error: None,
                        connected_peers: telemetry,
                    };
                    if let Ok(json) = serde_json::to_string_pretty(&status) {
                        let tmp = status_path_w.with_extension("tmp");
                        if fs::write(&tmp, json).is_ok() {
                            let _ = fs::rename(&tmp, &status_path_w);
                        }
                    }
                }
                _ = shutdown_w.changed() => {
                    if *shutdown_w.borrow() {
                        break;
                    }
                }
            }
        }
    });

    loop {
        let incoming = tokio::select! {
            inc = endpoint.accept() => match inc {
                Some(inc) => inc,
                None => break,
            },
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    break;
                }
                continue;
            }
        };

        let peers_c = peers.clone();
        let active_c = active_conns.clone();
        let peers_path_c = peers_path.clone();
        let pairing_path_c = pairing_path.clone();
        let api_port = http_api_port.unwrap_or_else(|| target.port());

        tokio::spawn(async move {
            let Ok(accepting) = incoming.accept() else {
                return;
            };
            let Ok(conn) = accepting.await else {
                return;
            };
            let remote = conn.remote_id();
            let alpn = conn.alpn().to_vec();

            if alpn == ALPN_PAIR {
                handle_pair_connection(conn, endpoint_id, pairing_path_c, api_port).await;
                return;
            }
            if alpn != ALPN_TUNNEL {
                conn.close(400u32.into(), b"unsupported alpn");
                return;
            }

            // Re-read peers.json synchronously on new connection so a newly paired
            // peer is accepted immediately without waiting for the 750ms ticker.
            let latest = load_peers_file(&peers_path_c);
            {
                let mut guard = peers_c.write().await;
                *guard = latest.clone();
            }
            if !latest.contains(&remote) {
                conn.close(403u32.into(), b"unauthorized peer");
                return;
            }

            {
                let mut active = active_c.lock().unwrap();
                active.entry(remote).or_default().push(conn.clone());
            }

            loop {
                match conn.accept_bi().await {
                    Ok((send, recv)) => {
                        tokio::spawn(relay_stream_to_tcp(send, recv, target));
                    }
                    Err(_) => break,
                }
            }
        });
    }

    endpoint.close().await;
    let _ = fs::remove_file(&status_path);
    Ok(())
}

async fn handle_pair_connection(
    conn: Connection,
    pc_endpoint_id: EndpointId,
    pairing_path: PathBuf,
    api_port: u16,
) {
    let Ok((mut send, mut recv)) = conn.accept_bi().await else {
        return;
    };
    let Ok(bytes) = recv.read_to_end(16 * 1024).await else {
        return;
    };
    let Ok(req) = serde_json::from_slice::<PairClaimRequest>(&bytes) else {
        let _ = send
            .write_all(
                &serde_json::to_vec(&PairClaimResponse {
                    ok: false,
                    sas_code: String::new(),
                    bundle: None,
                    error: Some("invalid pairing payload".into()),
                })
                .unwrap_or_default(),
            )
            .await;
        let _ = send.finish();
        return;
    };

    let remote_id = conn.remote_id().to_string();
    if req.endpoint_id != remote_id {
        let _ = send
            .write_all(
                &serde_json::to_vec(&PairClaimResponse {
                    ok: false,
                    sas_code: String::new(),
                    bundle: None,
                    error: Some("endpoint id mismatch".into()),
                })
                .unwrap_or_default(),
            )
            .await;
        let _ = send.finish();
        return;
    }

    let reply = match fs::read_to_string(&pairing_path)
        .ok()
        .and_then(|s| serde_json::from_str::<PairingFile>(&s).ok())
    {
        Some(pf) if now_unix() <= pf.expires_at => {
            let valid = verify_pair_proof(
                &pf.secret_b64,
                &remote_id,
                &req.nonce_b64,
                &req.proof_b64,
            )
            .unwrap_or(false);
            if !valid {
                PairClaimResponse {
                    ok: false,
                    sas_code: String::new(),
                    bundle: None,
                    error: Some("invalid pairing proof".into()),
                }
            } else {
                let sas_code = derive_sas_code(
                    &pf.secret_b64,
                    &pc_endpoint_id.to_string(),
                    &remote_id,
                )
                .unwrap_or_default();
                match forward_local_pair_claim(
                    api_port,
                    &remote_id,
                    &req.device_label,
                    &pf.secret_b64,
                )
                .await
                {
                    Ok(bundle) => PairClaimResponse {
                        ok: true,
                        sas_code,
                        bundle: Some(bundle),
                        error: None,
                    },
                    Err(err) => PairClaimResponse {
                        ok: false,
                        sas_code,
                        bundle: None,
                        error: Some(err.to_string()),
                    },
                }
            }
        }
        _ => PairClaimResponse {
            ok: false,
            sas_code: String::new(),
            bundle: None,
            error: Some("no active off-LAN pairing window".into()),
        },
    };

    if let Ok(raw) = serde_json::to_vec(&reply) {
        let _ = send.write_all(&raw).await;
    }
    let _ = send.finish();
}

async fn forward_local_pair_claim(
    api_port: u16,
    endpoint_id: &str,
    device_label: &str,
    secret_b64: &str,
) -> Result<serde_json::Value> {
    let body = serde_json::json!({
        "endpoint_id": endpoint_id,
        "device_label": device_label,
        "secret": secret_b64,
    })
    .to_string();
    let req = format!(
        "POST /api/pairing/v2/link-claim HTTP/1.1\r\n\
         Host: 127.0.0.1:{api_port}\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    );
    let mut tcp = TcpStream::connect(("127.0.0.1", api_port))
        .await
        .context("connect local Amethyst backend for link-claim")?;
    tcp.write_all(req.as_bytes()).await?;
    let mut resp = Vec::new();
    tcp.read_to_end(&mut resp).await?;
    let resp_str = String::from_utf8_lossy(&resp);
    let Some((head, json_body)) = resp_str.split_once("\r\n\r\n") else {
        bail!("malformed HTTP response from backend");
    };
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        bail!("backend rejected pairing claim: {json_body}");
    }
    let parsed: serde_json::Value = serde_json::from_str(json_body)?;
    Ok(parsed)
}

/// Persistent client tunnel binding `127.0.0.1:<port>` and forwarding over `iroh` QUIC.
pub struct ClientTunnel {
    endpoint: Endpoint,
    pc_endpoint_id: EndpointId,
    local_port: u16,
    conn_state: Arc<Mutex<Option<Connection>>>,
    last_error: Arc<Mutex<Option<String>>>,
    shutdown_tx: watch::Sender<bool>,
}

impl ClientTunnel {
    pub async fn start(
        data_dir: PathBuf,
        pc_endpoint_id: EndpointId,
        listen_addr: SocketAddr,
    ) -> Result<Self> {
        let secret = load_or_create_secret_key(&data_dir)?;
        let endpoint = build_endpoint(secret, vec![ALPN_TUNNEL.to_vec()]).await?;
        let listener = TcpListener::bind(listen_addr)
            .await
            .context("bind local tunnel port")?;
        let local_port = listener.local_addr()?.port();
        let conn_state: Arc<Mutex<Option<Connection>>> = Arc::new(Mutex::new(None));
        let connect_gate: Arc<tokio::sync::Mutex<()>> = Arc::new(tokio::sync::Mutex::new(()));
        let last_error: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let (shutdown_tx, shutdown_rx) = watch::channel(false);

        let tunnel = Self {
            endpoint: endpoint.clone(),
            pc_endpoint_id,
            local_port,
            conn_state: conn_state.clone(),
            last_error: last_error.clone(),
            shutdown_tx,
        };

        // Pre-warm QUIC connection in background so the first HTTP/WS call has 0 connect wait.
        let ep_warm = endpoint.clone();
        let conn_warm = conn_state.clone();
        let gate_warm = connect_gate.clone();
        let err_warm = last_error.clone();
        let mut sd_warm = shutdown_rx.clone();
        tokio::spawn(async move {
            // Start connecting right away in parallel with relay discovery so first UI calls avoid cold-start wait.
            let mut backoff_ms = 150_u64;
            loop {
                match get_or_connect(&ep_warm, pc_endpoint_id, &conn_warm, &gate_warm, &err_warm).await {
                    Ok(_) => backoff_ms = 500,
                    Err(_) => backoff_ms = (backoff_ms * 2).min(5000),
                }
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(backoff_ms)) => {}
                    _ = sd_warm.changed() => {
                        if *sd_warm.borrow() {
                            break;
                        }
                    }
                }
            }
        });

        // TCP accept loop -> multiplexed QUIC bi-streams.
        let mut sd_accept = shutdown_rx;
        tokio::spawn(async move {
            loop {
                let accepted = tokio::select! {
                    res = listener.accept() => match res {
                        Ok((tcp, _)) => tcp,
                        Err(_) => break,
                    },
                    _ = sd_accept.changed() => {
                        if *sd_accept.borrow() {
                            break;
                        }
                        continue;
                    }
                };
                let _ = accepted.set_nodelay(true);
                let ep = endpoint.clone();
                let cs = conn_state.clone();
                let gate = connect_gate.clone();
                let err_box = last_error.clone();
                tokio::spawn(async move {
                    let Ok(conn) = get_or_connect(&ep, pc_endpoint_id, &cs, &gate, &err_box).await else {
                        return;
                    };
                    let stream = match conn.open_bi().await {
                        Ok(s) => s,
                        Err(_) => {
                            // Connection died (e.g. Wi-Fi -> 5G switch); drop stale handle and retry once.
                            *cs.lock().unwrap() = None;
                            let Ok(fresh) = get_or_connect(&ep, pc_endpoint_id, &cs, &gate, &err_box).await else {
                                return;
                            };
                            let Ok(s) = fresh.open_bi().await else {
                                *cs.lock().unwrap() = None;
                                return;
                            };
                            s
                        }
                    };
                    let (send, recv) = stream;
                    forward_tcp_quic(accepted, send, recv).await;
                });
            }
        });

        Ok(tunnel)
    }

    pub fn local_port(&self) -> u16 {
        self.local_port
    }

    pub fn endpoint_id(&self) -> EndpointId {
        self.endpoint.id()
    }

    pub async fn network_changed_async(&self) {
        self.endpoint.network_change().await;
    }

    pub fn network_changed(&self) {
        let ep = self.endpoint.clone();
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                ep.network_change().await;
            });
        }
    }

    pub fn status(&self) -> LinkStatus {
        let guard = self.conn_state.lock().unwrap();
        let active = guard.as_ref().filter(|c| c.close_reason().is_none());
        let (connected, path, rtt_ms) = if let Some(conn) = active {
            let (p, rtt) = path_metrics(conn);
            (true, p, rtt)
        } else {
            (false, "connecting".to_string(), -1)
        };
        LinkStatus {
            running: true,
            connected,
            endpoint_id: self.endpoint.id().to_string(),
            pc_endpoint_id: self.pc_endpoint_id.to_string(),
            path,
            rtt_ms,
            port: self.local_port,
            alpn: String::from_utf8_lossy(ALPN_TUNNEL).to_string(),
            error: self.last_error.lock().unwrap().clone(),
            connected_peers: Vec::new(),
        }
    }

    pub async fn stop(self) {
        let _ = self.shutdown_tx.send(true);
        self.endpoint.close().await;
    }
}

async fn get_or_connect(
    ep: &Endpoint,
    pc_id: EndpointId,
    slot: &Arc<Mutex<Option<Connection>>>,
    gate: &Arc<tokio::sync::Mutex<()>>,
    err_box: &Arc<Mutex<Option<String>>>,
) -> Result<Connection> {
    if let Some(existing) = slot
        .lock()
        .unwrap()
        .as_ref()
        .filter(|c| c.close_reason().is_none())
        .cloned()
    {
        return Ok(existing);
    }
    let _guard = gate.lock().await;
    if let Some(existing) = slot
        .lock()
        .unwrap()
        .as_ref()
        .filter(|c| c.close_reason().is_none())
        .cloned()
    {
        return Ok(existing);
    }
    match ep.connect(EndpointAddr::new(pc_id), ALPN_TUNNEL).await {
        Ok(conn) => {
            *slot.lock().unwrap() = Some(conn.clone());
            *err_box.lock().unwrap() = None;
            Ok(conn)
        }
        Err(e) => {
            *err_box.lock().unwrap() = Some(e.to_string());
            Err(e.into())
        }
    }
}

/// Execute one off-LAN pairing claim over `ALPN_PAIR`.
pub async fn claim_pair_uri(
    data_dir: &Path,
    uri: &str,
    device_label: &str,
) -> Result<serde_json::Value> {
    let parsed = parse_pair_uri(uri)?;
    let secret = load_or_create_secret_key(data_dir)?;
    let endpoint = build_endpoint(secret, vec![ALPN_PAIR.to_vec()]).await?;
    let my_id = endpoint.id().to_string();

    let mut nonce = [0u8; 16];
    rand::rng().fill_bytes(&mut nonce);
    let nonce_b64 = BASE64URL_NOPAD.encode(&nonce);
    let proof_b64 = compute_pair_proof(&parsed.secret_b64, &my_id, &nonce_b64)?;

    let conn = endpoint
        .connect(EndpointAddr::new(parsed.endpoint_id), ALPN_PAIR)
        .await
        .context("connect to PC for off-LAN pairing")?;
    let (mut send, mut recv) = conn.open_bi().await.context("open pairing stream")?;
    let req = PairClaimRequest {
        endpoint_id: my_id,
        device_label: device_label.to_string(),
        nonce_b64,
        proof_b64,
    };
    send.write_all(&serde_json::to_vec(&req)?).await?;
    send.finish()?;
    let resp_bytes = recv.read_to_end(64 * 1024).await?;
    endpoint.close().await;

    let resp: PairClaimResponse = serde_json::from_slice(&resp_bytes)?;
    if !resp.ok {
        bail!("{}", resp.error.unwrap_or_else(|| "pairing rejected".into()));
    }
    Ok(serde_json::json!({
        "ok": true,
        "sas_code": resp.sas_code,
        "pc_endpoint_id": parsed.endpoint_id.to_string(),
        "bundle": resp.bundle,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_legacy_and_malformed_uris() {
        assert!(parse_pair_uri("nectarlink://pair?v=0&id=abc&s=123").is_err());
        assert!(parse_pair_uri("amethyst://pair?id=abc&s=123").is_err());
        assert!(parse_pair_uri("amethyst-link://pair?v=1&id=abc&s=123").is_err());
    }

    #[test]
    fn round_trips_pair_uri_and_proof() {
        let dir = std::env::temp_dir().join(format!("amethyst-link-test-{}", now_unix()));
        let key = load_or_create_secret_key(&dir).unwrap();
        let id = key.public();
        let secret_b64 = BASE64URL_NOPAD.encode(b"0123456789abcdef0123456789abcdef");
        let uri = format_pair_uri(&id, &secret_b64, "My Desktop");
        let parsed = parse_pair_uri(&uri).unwrap();
        assert_eq!(parsed.endpoint_id, id);
        assert_eq!(parsed.host_name, "My Desktop");
        let proof = compute_pair_proof(&secret_b64, &id.to_string(), "nonce123").unwrap();
        assert!(verify_pair_proof(&secret_b64, &id.to_string(), "nonce123", &proof).unwrap());
        assert!(!verify_pair_proof(&secret_b64, &id.to_string(), "wrong", &proof).unwrap());
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn end_to_end_quic_tunnel_forwards_tcp() {
        let base = std::env::temp_dir().join(format!("amethyst-link-e2e-{}", rand::random::<u64>()));
        let pc_dir = base.join("pc");
        let phone_dir = base.join("phone");

        // Echo HTTP-like target server
        let echo_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let echo_addr = echo_listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = echo_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    if let Ok(n) = sock.read(&mut buf).await
                        && n > 0
                    {
                        let _ = sock.write_all(&buf[..n]).await;
                    }
                });
            }
        });

        let pc_key = load_or_create_secret_key(&pc_dir).unwrap();
        let phone_key = load_or_create_secret_key(&phone_dir).unwrap();
        let pc_id = pc_key.public();
        let phone_id = phone_key.public();

        let peers_json = serde_json::to_string(&PeersFile {
            peers: vec![phone_id.to_string()],
        })
        .unwrap();
        fs::write(pc_dir.join("peers.json"), peers_json).unwrap();

        let (sd_tx, sd_rx) = watch::channel(false);
        let pc_dir_c = pc_dir.clone();
        let server_task = tokio::spawn(async move {
            serve(pc_dir_c, echo_addr, None, sd_rx).await.unwrap();
        });

        tokio::time::sleep(Duration::from_millis(250)).await;
        let tunnel = ClientTunnel::start(
            phone_dir.clone(),
            pc_id,
            "127.0.0.1:0".parse().unwrap(),
        )
        .await
        .unwrap();

        let mut client_tcp = TcpStream::connect(("127.0.0.1", tunnel.local_port()))
            .await
            .unwrap();
        client_tcp.write_all(b"PING_AMETHYST_QUIC").await.unwrap();
        let mut got = [0u8; 18];
        client_tcp.read_exact(&mut got).await.unwrap();
        assert_eq!(&got, b"PING_AMETHYST_QUIC");

        tunnel.stop().await;
        let _ = sd_tx.send(true);
        let _ = server_task.await;
        let _ = fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn unauthorized_peer_cannot_tunnel() {
        let base = std::env::temp_dir().join(format!("amethyst-link-unauth-{}", rand::random::<u64>()));
        let pc_dir = base.join("pc");
        let rogue_dir = base.join("rogue");

        let echo_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let echo_addr = echo_listener.local_addr().unwrap();

        let pc_key = load_or_create_secret_key(&pc_dir).unwrap();
        let pc_id = pc_key.public();
        fs::write(pc_dir.join("peers.json"), r#"{"peers":[]}"#).unwrap();

        let (sd_tx, sd_rx) = watch::channel(false);
        let pc_dir_c = pc_dir.clone();
        let server_task = tokio::spawn(async move {
            serve(pc_dir_c, echo_addr, None, sd_rx).await.unwrap();
        });

        tokio::time::sleep(Duration::from_millis(250)).await;
        let rogue_key = load_or_create_secret_key(&rogue_dir).unwrap();
        let ep = build_endpoint(rogue_key, vec![ALPN_TUNNEL.to_vec()]).await.unwrap();
        if let Ok(conn) = ep.connect(EndpointAddr::new(pc_id), ALPN_TUNNEL).await {
            // Even if TLS handshake finishes before server checks peers.json,
            // server immediately closes with 403 and never opens/forwards bi-streams.
            let closed = tokio::time::timeout(Duration::from_secs(3), conn.closed()).await;
            assert!(closed.is_ok(), "server must close unauthorized peer connection");
        }
        ep.close().await;
        let _ = sd_tx.send(true);
        let _ = server_task.await;
        let _ = fs::remove_dir_all(&base);
    }
}

