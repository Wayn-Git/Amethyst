use std::{net::SocketAddr, path::PathBuf};

use amethyst_link::{
    ClientTunnel, claim_pair_uri, format_pair_uri, load_or_create_secret_key, serve,
};
use anyhow::Result;
use clap::{Parser, Subcommand};
use tokio::sync::watch;

#[derive(Parser)]
#[command(name = "amethyst-link", version, about = "Native Amethyst QUIC off-LAN tunnel")]
struct Cli {
    #[arg(long, default_value = ".amethyst-link")]
    data_dir: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Print this machine's persistent Amethyst EndpointId.
    Id,
    /// Print an isolated `amethyst-link://pair?v=0&...` URI.
    PairUri {
        #[arg(long)]
        secret: String,
        #[arg(long, default_value = "Amethyst PC")]
        name: String,
    },
    /// Serve incoming `iroh` QUIC tunnel streams to a local Amethyst backend port.
    Serve {
        #[arg(long, default_value = "127.0.0.1:8000")]
        target: SocketAddr,
        #[arg(long)]
        api_port: Option<u16>,
    },
    /// Connect a local TCP port to a paired PC's EndpointId over QUIC (for testing/desktop peers).
    Connect {
        #[arg(long)]
        peer: String,
        #[arg(long, default_value = "127.0.0.1:0")]
        listen: SocketAddr,
    },
    /// Claim an `amethyst-link://pair?v=0&...` URI over QUIC.
    Pair {
        #[arg(long)]
        uri: String,
        #[arg(long, default_value = "Amethyst Companion")]
        label: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Id => {
            let key = load_or_create_secret_key(&cli.data_dir)?;
            println!("{}", key.public());
        }
        Command::PairUri { secret, name } => {
            let key = load_or_create_secret_key(&cli.data_dir)?;
            println!("{}", format_pair_uri(&key.public(), &secret, &name));
        }
        Command::Serve { target, api_port } => {
            let (tx, rx) = watch::channel(false);
            tokio::spawn(async move {
                let _ = tokio::signal::ctrl_c().await;
                let _ = tx.send(true);
            });
            serve(cli.data_dir, target, api_port, rx).await?;
        }
        Command::Connect { peer, listen } => {
            let peer_id = peer.trim().parse()?;
            let tunnel = ClientTunnel::start(cli.data_dir, peer_id, listen).await?;
            println!("{}", serde_json::to_string(&tunnel.status())?);
            let _ = tokio::signal::ctrl_c().await;
            tunnel.stop().await;
        }
        Command::Pair { uri, label } => {
            let out = claim_pair_uri(&cli.data_dir, &uri, &label).await?;
            println!("{}", serde_json::to_string(&out)?);
        }
    }
    Ok(())
}

