use crate::worker;
use anyhow::{Result, ensure};
use reqwest::Url;
use std::{fs, io::Write, os::windows::process::CommandExt, path::PathBuf, process::Command};

pub struct DemoLink {
    pub origin: String,
    pub path: String,
}

impl DemoLink {
    pub fn parse(input: &str) -> Option<Self> {
        if input.len() > 2048 {
            return None;
        }
        let launch = Url::parse(input).ok()?;
        let url = if launch.scheme() == "demoroom" {
            // Windows ShellExecute can insert "/" before the query.
            if launch.host_str() != Some("open")
                || !matches!(launch.path(), "" | "/")
                || !launch.username().is_empty()
                || launch.password().is_some()
                || launch.port().is_some()
                || launch.fragment().is_some()
            {
                return None;
            }
            let mut query = launch.query_pairs();
            let (key, value) = query.next()?;
            if key != "url" || query.next().is_some() {
                return None;
            }
            Url::parse(&value).ok()?
        } else {
            launch
        };
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return None;
        }
        let origin = worker::origin(&url.origin().ascii_serialization()).ok()?;
        let (kind, token) = url.path().strip_prefix('/')?.split_once('/')?;
        if token.len() != 43
            || !token
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        {
            return None;
        }
        let base = match kind {
            "s" => "shared",
            "listen" => "shared/listen",
            _ => return None,
        };
        Some(Self {
            origin,
            path: format!("{base}/{token}"),
        })
    }

    pub fn listen_only(&self) -> bool {
        self.path.starts_with("shared/listen/")
    }
}

fn inbox() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("DemoRoom"))
}

pub fn forward(input: &str) -> Result<()> {
    let dir = inbox().ok_or_else(|| anyhow::anyhow!("Local app data unavailable"))?;
    fs::create_dir_all(&dir)?;
    let mut file = tempfile::NamedTempFile::new_in(&dir)?;
    file.write_all(&worker::protect(&mut input.as_bytes().to_vec(), true)?)?;
    file.persist(dir.join("open-demo.dat"))?;
    Ok(())
}

pub fn take() -> Option<DemoLink> {
    let dir = inbox()?;
    let claimed = dir.join("open-demo-reading.dat");
    fs::rename(dir.join("open-demo.dat"), &claimed).ok()?;
    let bytes = fs::read(&claimed);
    let _ = fs::remove_file(claimed);
    let input = worker::protect(&mut bytes.ok()?, false).ok()?;
    DemoLink::parse(std::str::from_utf8(&input).ok()?)
}

pub fn register() -> Result<()> {
    let exe = std::env::current_exe()?;
    let command = format!("\"{}\" \"%1\"", exe.display());
    let key = r"HKCU\Software\Classes\demoroom";
    let reg = PathBuf::from(
        std::env::var_os("SystemRoot")
            .ok_or_else(|| anyhow::anyhow!("Windows directory unavailable"))?,
    )
    .join("System32")
    .join("reg.exe");
    let open = format!(r"{key}\shell\open\command");
    for args in [
        ["add", key, "/v", "URL Protocol", "/f"].as_slice(),
        ["add", &open, "/ve", "/d", &command, "/f"].as_slice(),
    ] {
        ensure!(
            Command::new(&reg)
                .creation_flags(0x0800_0000)
                .args(args)
                .output()?
                .status
                .success(),
            "Unable to register DemoRoom links"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separates_private_and_public_links_and_rejects_other_routes() {
        let token = "T".repeat(43);
        let private = DemoLink::parse(&format!(
            "demoroom://open?url=https%3A%2F%2Froom.test%2Fs%2F{token}"
        ))
        .unwrap();
        assert_eq!(private.origin, "https://room.test");
        assert_eq!(private.path, format!("shared/{token}"));
        assert!(!private.listen_only());
        let windows = DemoLink::parse(&format!(
            "demoroom://open/?url=http%3A%2F%2F127.0.0.1%3A3000%2Flisten%2F{token}"
        ))
        .unwrap();
        assert_eq!(windows.origin, "http://127.0.0.1:3000");
        assert!(windows.listen_only());
        assert!(
            DemoLink::parse(&format!("http://127.0.0.1:3000/listen/{token}"))
                .unwrap()
                .listen_only()
        );
        for invalid in [
            format!("http://room.test/listen/{token}"),
            format!("https://user@room.test/listen/{token}"),
            format!("https://room.test/s/{token}?next"),
            format!("https://room.test/join/{token}"),
            format!("demoroom://other?url=https://room.test/s/{token}"),
        ] {
            assert!(DemoLink::parse(&invalid).is_none());
        }
    }
}
