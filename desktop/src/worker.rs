use crate::sync::{self, Job};
#[path = "background.rs"]
mod background;
use anyhow::{Context, Result, ensure};
use reqwest::{
    Url,
    blocking::{Client, RequestBuilder, multipart},
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::{
    fs,
    io::Read,
    path::PathBuf,
    ptr::{null, null_mut},
    sync::mpsc::{Receiver, Sender},
    time::Duration,
};
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};

pub enum Command {
    Login(String, String, String),
    Refresh,
    Home,
    Register(String, String, String, String),
    Request {
        method: reqwest::Method,
        path: String,
        body: Value,
        file: Option<PathBuf>,
    },
    Stream(String),
    Guest(String, String, bool),
    Download(String, PathBuf),
    Export(Row, PathBuf),
    Picture(String),
    Recheck(Option<String>, String),
    Upload(String, PathBuf, String),
    Follow(Row, bool),
    Stop(String),
    Logout,
    Check,
    Quit,
}
#[derive(Clone, Default)]
pub struct Row {
    pub id: String,
    pub title: String,
    pub group: String,
    pub kind: String,
    pub info: Value,
    pub source: Value,
    pub band: String,
    pub detail: String,
    pub tracks: Vec<(String, String, u64)>,
}
pub enum Event {
    Library(String, String, Value, Vec<Row>),
    Data(String, Value),
    Saved(Value),
    ReactionsChanged(String),
    Picture(String, Vec<u8>),
    Status(Vec<(String, String, String)>),
    Sound(String, Vec<u8>),
    Revoked(String),
    Registered,
    Published(u64),
    Favourite(String),
    Message(String),
    Done,
    SignedOut,
    Quit,
}

pub(crate) fn protect(data: &mut [u8], encrypt: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into()?,
        pbData: data.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // DPAPI allocates the result for this Windows user. Copy it before releasing it.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(bytes)
    }
}
pub fn music() -> PathBuf {
    PathBuf::from(std::env::var_os("USERPROFILE").unwrap())
        .join("Music")
        .join("DemoRoom")
}
fn config() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap())
        .join("DemoRoom")
        .join("sync.dat")
}
fn save(jobs: &[Job]) -> Result<()> {
    let file = config();
    fs::create_dir_all(file.parent().unwrap())?;
    let tmp = file.with_extension("tmp");
    fs::write(&tmp, protect(&mut serde_json::to_vec(jobs)?, true)?)?;
    fs::rename(tmp, file)?;
    Ok(())
}
fn load() -> Result<Vec<Job>> {
    if !config().try_exists()? {
        return Ok(vec![]);
    }
    Ok(serde_json::from_slice(&protect(
        &mut fs::read(config())?,
        false,
    )?)?)
}

pub fn origin(text: &str) -> Result<String> {
    let url = Url::parse(text.trim())?;
    ensure!(
        url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none(),
        "Enter only the server origin"
    );
    ensure!(
        url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))),
        "Use HTTPS or localhost"
    );
    Ok(url.origin().ascii_serialization())
}
fn fetch(request: RequestBuilder) -> Result<Vec<u8>> {
    let response = request.send()?.error_for_status()?;
    ensure!(response.status().is_success(), "Unexpected server response");
    let mut bytes = vec![];
    response.take(55_000_001).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 55_000_000, "Response too large");
    Ok(bytes)
}
fn http_status(error: &anyhow::Error) -> Option<u16> {
    Some(error.downcast_ref::<reqwest::Error>()?.status()?.as_u16())
}
fn json(request: RequestBuilder) -> Result<Value> {
    Ok(serde_json::from_slice(&fetch(request)?)?)
}
fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().into()
}
fn list(v: &Value) -> Result<&Vec<Value>> {
    v.as_array().context("Expected a DemoRoom library")
}
struct Session {
    origin: String,
    token: String,
    user: String,
    name: String,
}
impl Session {
    fn api(&self, client: &Client, path: &str) -> RequestBuilder {
        client
            .get(format!("{}/api/{path}", self.origin))
            .bearer_auth(&self.token)
    }
    fn library(&self, c: &Client) -> Result<(Value, Vec<Row>)> {
        let bands = json(self.api(c, "bands"))?;
        // Older servers can supply playable catalogues without link metadata.
        let details = match json(self.api(c, "demos")) {
            Err(e) if http_status(&e) == Some(401) => return Err(e),
            other => other.unwrap_or_default(),
        };
        let by_id: std::collections::HashMap<_, _> = details
            .as_array()
            .into_iter()
            .flatten()
            .map(|d| (text(d, "_id"), d))
            .collect();
        let mut rows = vec![];
        for band in list(&bands)? {
            let id = text(band, "_id");
            sync::validate_id(&id)?;
            let band = id.clone();
            let cat = json(self.api(c, &format!("bands/{id}/releases?mixes=selected")))?;
            let group = if cat["personal"] == true {
                "Personal".into()
            } else {
                text(&cat, "name")
            };
            let demos = list(&cat["demos"])?;
            let mut versions = std::collections::HashMap::new();
            for d in demos {
                let id = d["_id"].as_str().context("Missing demo ID")?;
                sync::validate_id(id)?;
                for mix in list(&d["versions"])? {
                    if let (Some(key), Some(n)) =
                        (mix["_id"].as_str(), mix["versionNumber"].as_u64())
                    {
                        versions.insert((id, key), n);
                    }
                }
                let title = text(d, "title");
                let Some(&n) = d["currentVersionId"]
                    .as_str()
                    .and_then(|mix| versions.get(&(id, mix)))
                else {
                    continue;
                };
                rows.push(Row {
                    id: id.to_owned(),
                    title: title.clone(),
                    kind: "demo".into(),
                    group: group.clone(),
                    detail: format!("Version {n}"),
                    info: by_id.get(id).copied().cloned().unwrap_or_default(),
                    source: d.clone(),
                    band: band.clone(),
                    tracks: vec![(title, id.to_owned(), n)],
                });
            }
            for r in list(&cat["releases"])? {
                let id = text(r, "_id");
                sync::validate_id(&id)?;
                let tracks = list(&r["tracks"])?;
                let mut row = Row {
                    id,
                    title: text(r, "title"),
                    kind: "release".into(),
                    source: r.clone(),
                    band: band.clone(),
                    group: group.clone(),
                    detail: format!("{}  /  {} tracks", text(r, "type"), tracks.len()),
                    ..Default::default()
                };
                for t in tracks {
                    if let (Some(demo), Some(mix)) = (t["demoId"].as_str(), t["versionId"].as_str())
                        && let Some(&n) = versions.get(&(demo, mix))
                    {
                        row.tracks.push((text(t, "title"), demo.to_owned(), n));
                    }
                }
                rows.push(row);
            }
        }
        Ok((bands, rows))
    }
}

fn save_new(
    path: &std::path::Path,
    cancelled: &AtomicBool,
    write: impl FnOnce(&mut fs::File) -> Result<()>,
) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().context("Choose a destination")?)?;
    write(tmp.as_file_mut())?;
    ensure!(!cancelled.load(Ordering::Acquire), "Cancelled");
    tmp.persist_noclobber(path)
        .context("Choose a new file name. Existing files are kept.")?;
    Ok(())
}
impl Row {
    pub fn updated_at(&self) -> Option<&str> {
        let data = if self.kind == "release" {
            &self.source
        } else {
            &self.info
        };
        data["updatedAt"].as_str()
    }
    pub fn archive(&self) -> bool {
        self.tracks.len() > 1 || matches!(self.source["type"].as_str(), Some("EP" | "Album"))
    }
    pub fn cover(&self) -> String {
        format!(
            "bands/{}/releases/{}/cover?revision={}",
            self.band, self.id, self.source["revision"]
        )
    }
}
fn export(
    row: &Row,
    to: &std::path::Path,
    cancelled: &AtomicBool,
    mut get: impl FnMut(&str) -> Result<Vec<u8>>,
) -> Result<()> {
    use std::io::{Cursor, Write};
    ensure!(
        !row.tracks.is_empty()
            && (row.kind != "release"
                || row.source["tracks"]
                    .as_array()
                    .is_some_and(|t| t.len() == row.tracks.len())),
        "Choose a recording for every track."
    );
    let cover = if row.source["crop"].is_object() {
        Some(get(&row.cover())?)
    } else {
        None
    };
    let year = text(&row.source, "releaseDate")
        .get(..4)
        .and_then(|y| y.parse::<i32>().ok());
    let meta = json!({"title":row.title,"artist":row.source["artist"],"year":year});
    save_new(to, cancelled, |file| {
        let mut archive = row.archive().then(|| zip::ZipWriter::new(&mut *file));
        for (i, (title, id, n)) in row.tracks.iter().enumerate() {
            sync::validate_id(id)?;
            let bytes = get(&format!("demos/{id}/versions/{n}/download"))?;
            ensure!(!bytes.is_empty(), "Missing audio");
            let mut data = Cursor::new(bytes);
            sync::music_tag(&meta, title, i, row.tracks.len(), cover.as_deref())
                .write_to_file(&mut data, id3::Version::Id3v23)?;
            if let Some(zip) = &mut archive {
                let name: String = title
                    .chars()
                    .take(60)
                    .map(|c| {
                        if c.is_alphanumeric() || " -_".contains(c) {
                            c
                        } else {
                            '_'
                        }
                    })
                    .collect();
                zip.start_file(
                    format!("{:02} - {name}.mp3", i + 1),
                    zip::write::SimpleFileOptions::default()
                        .compression_method(zip::CompressionMethod::Stored),
                )?;
                zip.write_all(data.get_ref())?;
            } else {
                drop(archive);
                file.write_all(data.get_ref())?;
                return Ok(());
            }
        }
        if let Some(zip) = archive {
            zip.finish()?;
        }
        Ok(())
    })
}
// A stale audio URL or comment can mean either a new mix or revoked
// access. Only the metadata route can distinguish those states.
fn refresh_link(tx: &Sender<Event>, path: &str, request: RequestBuilder) -> Result<()> {
    let response = request.send()?;
    match response.status().as_u16() {
        403 => {
            let denial: Value = response.json().unwrap_or_default();
            tx.send(Event::Revoked(path.into()))?;
            tx.send(Event::Data(
                path.into(),
                json!({"denied":true,"pending":denial["pending"]}),
            ))?;
        }
        404 => tx.send(Event::Revoked(path.into()))?,
        200 => tx.send(Event::Data(path.into(), response.json()?))?,
        _ => {
            response.error_for_status()?;
            anyhow::bail!("Unable to refresh access");
        }
    }
    Ok(())
}
pub fn worker(rx: Receiver<Command>, tx: Sender<Event>) -> Result<()> {
    let c = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90))
        .build()?;
    run(rx, tx, c, load()?, None)
}

#[cfg(test)]
pub fn live_worker(rx: Receiver<Command>, tx: Sender<Event>) -> Result<()> {
    let c = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()?;
    run(rx, tx, c, vec![], None)
}
fn run(
    rx: Receiver<Command>,
    tx: Sender<Event>,
    c: Client,
    mut jobs: Vec<Job>,
    mut session: Option<Session>,
) -> Result<()> {
    let mut background = background::Background::new(c.clone(), tx.clone());
    background.check(&jobs)?;
    while let Ok(command) = rx.recv() {
        if matches!(command, Command::Quit) {
            break;
        }
        let check = matches!(command, Command::Check | Command::Recheck(..));
        let result = (|| -> Result<()> {
            match command {
                Command::Check => return background.check(&jobs),
                Command::Recheck(public_origin, path) => {
                    let request = if let Some(host) = public_origin {
                        guest_request(&c, &host, &path)?
                    } else {
                        session.as_ref().context("Sign in first")?.api(&c, &path)
                    };
                    if let Ok(response) = request.send() {
                        if matches!(response.status().as_u16(), 401 | 403 | 404) {
                            tx.send(Event::Revoked(path))?;
                        } else if response.status().is_success() && path.starts_with("shared/") {
                            tx.send(Event::Data(path, response.json()?))?;
                        }
                    }
                    return Ok(());
                }
                Command::Guest(host, path, audio) => {
                    let request = guest_request(&c, &host, &path)?;
                    if audio {
                        match fetch(request) {
                            Ok(bytes) => tx.send(Event::Sound(path, bytes))?,
                            Err(e) if matches!(http_status(&e), Some(403 | 404)) => {
                                let base = crate::metadata_path(&path)
                                    .context("Invalid listening link")?;
                                refresh_link(&tx, base, guest_request(&c, &host, base)?)?;
                            }
                            Err(e) => return Err(e),
                        }
                    } else {
                        refresh_link(&tx, &path, request)?;
                    }
                    return Ok(());
                }
                Command::Register(host, username, email, password) => {
                    let host = origin(&host)?;
                    let data = json(c.post(format!("{host}/api/users/register")).json(&json!({"username":username.trim(),"email":email.trim(),"password":password})))?;
                    tx.send(Event::Registered)?;
                    let message = if data["verificationRequired"] == true {
                        "Check your inbox for a verification link. Use web login to resend it."
                    } else {
                        "Account created. Sign in to continue."
                    };
                    tx.send(Event::Message(message.into()))?;
                    return Ok(());
                }
                Command::Login(host, email, password) => {
                    let host = origin(&host)?;
                    let data = json(
                        c.post(format!("{host}/api/users/login"))
                            .json(&json!({"email":email.trim(),"password":password})),
                    ).map_err(|error| {
                        if http_status(&error) == Some(403) {
                            anyhow::anyhow!("Check whether you need email verification on the web login page.")
                        } else {
                            error
                        }
                    })?;
                    let user = text(&data["user"], "id");
                    sync::validate_id(&user)?;
                    ensure!(
                        jobs.iter().all(|j| j.origin == host && j.user == user),
                        "Disconnect the previous account's sync items before switching accounts."
                    );
                    let account = Session {
                        origin: host,
                        user,
                        token: text(&data, "token"),
                        name: text(&data["user"], "username"),
                    };
                    let fav = json(account.api(&c, "bands/favourite")).unwrap_or_default();
                    if !fav["favouriteBandId"].is_string() {
                        // The web home page also ensures that a new account has a personal destination.
                        let _ = fetch(
                            c.put(format!("{}/api/bands/personal", account.origin))
                                .bearer_auth(&account.token)
                                .json(&json!({})),
                        );
                    }
                    tx.send(Event::Favourite(text(&fav, "favouriteBandId")))?;
                    session = Some(account);
                }
                Command::Logout => {
                    background.logout();
                    session = None;
                    tx.send(Event::SignedOut)?;
                    return Ok(());
                }
                Command::Stop(id) => {
                    if let Some(s) = &session
                        && let Some(j) = jobs.iter().find(|j| j.id == id)
                    {
                        fetch(
                            c.delete(format!("{}/api/sync/{}/{}", s.origin, j.kind, id))
                                .bearer_auth(&s.token),
                        )?;
                    }
                    jobs.retain(|j| j.id != id);
                    save(&jobs)?;
                    background.check(&jobs)?;
                    tx.send(Event::Message(
                        "Stopped. Downloaded files remain in Music.".into(),
                    ))?;
                    return Ok(());
                }
                other => {
                    let s = session.as_ref().context("Sign in first")?;
                    match other {
                        Command::Refresh => {}
                        Command::Home => {
                            let fav = json(s.api(&c, "bands/favourite"))?;
                            tx.send(Event::Favourite(text(&fav, "favouriteBandId")))?;
                        }
                        Command::Stream(path) => {
                            match fetch(s.api(&c, &path)) {
                                Ok(bytes) => tx.send(Event::Sound(path, bytes))?,
                                Err(e) if matches!(http_status(&e), Some(403 | 404)) => {
                                    let base = crate::metadata_path(&path)
                                        .context("Invalid recording path")?;
                                    if base.starts_with("shared/") {
                                        refresh_link(&tx, base, s.api(&c, base))?;
                                    } else {
                                        tx.send(Event::Revoked(base.into()))?;
                                        return Err(e);
                                    }
                                }
                                Err(e) => return Err(e),
                            }
                            return Ok(());
                        }
                        Command::Picture(path) => {
                            tx.send(Event::Picture(path.clone(), fetch(s.api(&c, &path))?))?;
                            return Ok(());
                        }
                        cmd @ (Command::Export(..) | Command::Download(..)) => {
                            return background.download(c.clone(), s, cmd, tx.clone());
                        }
                        Command::Request {
                            method,
                            path,
                            body,
                            file,
                        } => {
                            let read = method == reqwest::Method::GET;
                            let mut request = c
                                .request(method, format!("{}/api/{path}", s.origin))
                                .bearer_auth(&s.token);
                            if let Some(file) = file {
                                ensure!(
                                    file.metadata()?.len() <= 50 * 1024 * 1024,
                                    "File exceeds 50 MiB"
                                );
                                let form = match path.as_str() {
                                    "demos" => multipart::Form::new()
                                        .file("audio", file)?
                                        .text("title", text(&body, "title"))
                                        .text("description", text(&body, "description"))
                                        .text("bandId", text(&body, "bandId")),
                                    "users/profile/photo" => {
                                        multipart::Form::new().file("photo", file)?
                                    }
                                    _ => multipart::Form::new()
                                        .file("artwork", file)?
                                        .text("draft", body.to_string()),
                                };
                                request = request.multipart(form);
                            } else if !body.is_null() {
                                request = request.json(&body);
                            }
                            let shared = path.starts_with("shared/");
                            if read && shared && path.split('/').count() == 2 {
                                return refresh_link(&tx, &path, request);
                            }
                            let response = request.send()?;
                            if shared && matches!(response.status().as_u16(), 403 | 404 | 409) {
                                let token = path.split('/').nth(1).context("Invalid link")?;
                                let base = format!("shared/{token}");
                                refresh_link(&tx, &base, s.api(&c, &base))?;
                                return Ok(());
                            }
                            if path.starts_with("listening-sets/shared/")
                                && response.status() == 404
                            {
                                tx.send(Event::Revoked(path.clone()))?;
                            }
                            let response = response.error_for_status()?;
                            ensure!(response.status().is_success(), "Unexpected server response");
                            let mut bytes = Vec::new();
                            response.take(8_000_001).read_to_end(&mut bytes)?;
                            ensure!(bytes.len() <= 8_000_000, "Response too large");
                            if read {
                                tx.send(Event::Data(path, serde_json::from_slice(&bytes)?))?;
                                return Ok(());
                            }
                            let result: Value = serde_json::from_slice(&bytes).unwrap_or_default();
                            if path.ends_with("/reaction") || path.ends_with("/reactions") {
                                let resource = path.split_once("/comments/").map_or_else(
                                    || path.clone(),
                                    |(thread, _)| format!("{thread}/comments"),
                                );
                                tx.send(Event::ReactionsChanged(resource))?;
                            } else if path.ends_with("/restore") {
                                tx.send(Event::Published(
                                    result["versionNumber"]
                                        .as_u64()
                                        .context("Missing published version")?,
                                ))?;
                            } else {
                                tx.send(Event::Saved(result))?;
                            }
                            if path.starts_with("shared/")
                                || path.ends_with("/comments")
                                || path.contains("/comments/")
                                || path.starts_with("users/")
                                || path.starts_with("review/")
                                || path.starts_with("listening-sets")
                            {
                                return Ok(());
                            }
                            background.check(&jobs)?;
                        }
                        Command::Upload(id, path, note) => {
                            ensure!(
                                path.metadata()?.len() <= 50 * 1024 * 1024,
                                "MP3 exceeds 50 MiB"
                            );
                            let form = multipart::Form::new()
                                .file("audio", path)?
                                .text("changeNote", note);
                            let mix = json(
                                c.post(format!("{}/api/demos/{id}/versions", s.origin))
                                    .bearer_auth(&s.token)
                                    .multipart(form),
                            )?;
                            tx.send(Event::Published(
                                mix["versionNumber"]
                                    .as_u64()
                                    .context("Missing published version")?,
                            ))?;
                            tx.send(Event::Message("Mix published".into()))?;
                            background.check(&jobs)?;
                        }
                        Command::Follow(row, latest) => {
                            let grant = json(
                                c.post(format!("{}/api/sync/{}/{}", s.origin, row.kind, row.id))
                                    .bearer_auth(&s.token)
                                    .json(&json!({"latest":latest})),
                            )?;
                            let folder = jobs
                                .iter()
                                .find(|j| j.id == row.id)
                                .map(|j| j.folder.clone())
                                .unwrap_or_else(|| sync::folder(&row.title, &row.id));
                            jobs.retain(|j| j.id != row.id);
                            jobs.push(Job {
                                origin: s.origin.clone(),
                                user: s.user.clone(),
                                id: row.id,
                                kind: row.kind,
                                title: row.title,
                                latest,
                                token: text(&grant, "token"),
                                folder,
                            });
                            save(&jobs)?;
                            background.check(&jobs)?;
                            tx.send(Event::Message("Sync enabled · checking files".into()))?;
                            return Ok(());
                        }
                        _ => unreachable!(),
                    }
                }
            }
            let s = session.as_ref().unwrap();
            let (bands, rows) = match s.library(&c) {
                Ok(library) => library,
                Err(e) => {
                    if http_status(&e) == Some(401) {
                        return Err(e);
                    }
                    tx.send(Event::Message(
                        "Library unavailable. Refresh before making another change.".into(),
                    ))?;
                    tx.send(Event::Library(
                        s.name.clone(),
                        s.user.clone(),
                        Value::Null,
                        vec![],
                    ))?;
                    return Ok(());
                }
            };
            tx.send(Event::Library(s.name.clone(), s.user.clone(), bands, rows))?;
            Ok(())
        })();
        if let Err(e) = result {
            let code = http_status(&e);
            if code == Some(401) && session.is_some() {
                background.logout();
                session = None;
                tx.send(Event::SignedOut)?;
            }
            tx.send(Event::Message(if code == Some(401) {
                "Sign in again or check your credentials".into()
            } else if code == Some(409) {
                "Conflict. Refresh and check your selections before saving again.".into()
            } else {
                e.downcast_ref::<reqwest::Error>()
                    .map(|err| {
                        format!(
                            "Request failed ({})",
                            err.status()
                                .map(|v| v.to_string())
                                .unwrap_or("connection error".into())
                        )
                    })
                    .unwrap_or_else(|| e.to_string())
            }))?;
        }
        if !check {
            tx.send(Event::Done)?;
        }
    }
    background.shutdown();
    tx.send(Event::Quit)?;
    Ok(())
}
fn guest_request(c: &Client, host: &str, path: &str) -> Result<RequestBuilder> {
    ensure!(
        path.starts_with("shared/listen/") && !path.contains(".."),
        "Invalid listen-only link"
    );
    Ok(c.get(format!("{}/api/{path}", origin(host)?)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn playback_and_logout_finish_while_a_download_is_blocked() -> Result<()> {
        use std::{io::Write, net::TcpListener, sync::mpsc, thread};
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let origin = format!("http://{}", listener.local_addr()?);
        let timeout = Duration::from_secs(5);
        listener.set_nonblocking(true)?;
        let accept = || -> Result<std::net::TcpStream> {
            let start = std::time::Instant::now();
            loop {
                match listener.accept() {
                    Ok((socket, _)) => {
                        socket.set_nonblocking(false)?;
                        socket.set_read_timeout(Some(timeout))?;
                        return Ok(socket);
                    }
                    Err(e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            && start.elapsed() < timeout =>
                    {
                        thread::sleep(Duration::from_millis(5))
                    }
                    Err(e) => return Err(e.into()),
                }
            }
        };
        let client = Client::builder().no_proxy().timeout(timeout).build()?;
        let (commands, rx) = mpsc::channel();
        let (tx, events) = mpsc::channel();
        let session = Session {
            origin,
            user: "test".into(),
            name: "test".into(),
            token: "test".into(),
        };
        let worker = thread::spawn(move || run(rx, tx, client, vec![], Some(session)));
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("download.mp3");
        commands.send(Command::Download("slow".into(), path.clone()))?;
        let mut slow = accept()?;
        let mut buf = [0; 1024];
        let n = slow.read(&mut buf)?;
        assert!(buf[..n].starts_with(b"GET /api/slow "));
        while !matches!(events.recv_timeout(timeout)?, Event::Done) {}
        commands.send(Command::Stream("play".into()))?;
        let mut fast = accept()?;
        let n = fast.read(&mut buf)?;
        assert!(buf[..n].starts_with(b"GET /api/play "));
        fast.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nplay")?;
        loop {
            if let Event::Sound(_, bytes) = events.recv_timeout(timeout)? {
                assert_eq!(bytes, b"play");
                break;
            }
        }
        commands.send(Command::Logout)?;
        while !matches!(events.recv_timeout(timeout)?, Event::SignedOut) {}
        slow.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nslow")?;
        commands.send(Command::Quit)?;
        worker.join().unwrap()?;
        assert!(!path.exists());
        Ok(())
    }

    #[test]
    fn library_matches_versions_and_access_by_id_and_fails_closed() -> Result<()> {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
        };
        for status in [200, 503, 401] {
            let server = TcpListener::bind("127.0.0.1:0")?;
            let origin = format!("http://{}", server.local_addr()?);
            let task = std::thread::spawn(move || {
                let demo = "a".repeat(24);
                let band = "b".repeat(24);
                let replies = [
                    ("bands".into(), 200, json!([{"_id":band}])),
                    (
                        "demos".into(),
                        status,
                        json!([{"_id":"unrelated","shared":false},{"_id":demo,"listenOnlyLink":true}]),
                    ),
                    (
                        format!("bands/{band}/releases?mixes=selected"),
                        200,
                        json!({"personal":true,
                    "demos":[{"_id":demo,"title":"Test","currentVersionId":"new","versions":[{"_id":"new","versionNumber":2},{"_id":"old","versionNumber":1}]}],
                    "releases":[{"_id":"c".repeat(24),"tracks":[{"title":"Saved","demoId":demo,"versionId":"old"}]}]}),
                    ),
                ];
                for (path, code, value) in replies {
                    let (mut socket, _) = server.accept().unwrap();
                    let headers = BufReader::new(&socket)
                        .lines()
                        .map(|l| l.unwrap())
                        .take_while(|l| !l.is_empty())
                        .collect::<Vec<_>>();
                    assert_eq!(headers[0], format!("GET /api/{path} HTTP/1.1"));
                    assert!(
                        headers
                            .iter()
                            .any(|h| h.eq_ignore_ascii_case("authorization: Bearer sample"))
                    );
                    let body = value.to_string();
                    write!(socket,"HTTP/1.1 {code} Test\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).unwrap();
                    if code == 401 {
                        break;
                    }
                }
            });
            let session = Session {
                origin,
                user: "test".into(),
                token: "sample".into(),
                name: "Test".into(),
            };
            let result = session.library(
                &Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_secs(3))
                    .build()?,
            );
            if status == 401 {
                assert_eq!(result.err().as_ref().and_then(http_status), Some(401));
            } else {
                let (_, rows) = result?;
                assert_eq!(rows[0].tracks[0].2, 2);
                assert_eq!(rows[1].tracks[0].2, 1);
                assert_eq!(
                    crate::design::sharing(&rows[0].info),
                    if status == 200 {
                        "Listen only"
                    } else {
                        "Sharing unknown"
                    }
                );
            }
            task.join().unwrap();
        }
        Ok(())
    }
    #[test]
    fn dates_come_from_the_correct_catalogue() {
        let mut row = Row {
            kind: "release".into(),
            source: json!({"updatedAt":"2026-12-02"}),
            info: json!({"updatedAt":"2026-12-01"}),
            ..Default::default()
        };
        assert_eq!(row.updated_at(), Some("2026-12-02"));
        row.kind = "demo".into();
        assert_eq!(row.updated_at(), Some("2026-12-01"));
    }
    #[test]
    fn failed_export_keeps_existing_files_and_removes_partial_archives() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("music.zip");
        let row = Row {
            tracks: vec![
                ("A".into(), "a".repeat(24), 1),
                ("B".into(), "b".repeat(24), 1),
            ],
            ..Default::default()
        };
        let mut calls = 0;
        assert!(
            export(&row, &path, &AtomicBool::new(false), |_| {
                calls += 1;
                ensure!(calls < 2, "Download failed");
                Ok(vec![1; 2048])
            })
            .is_err()
        );
        assert_eq!(calls, 2);
        assert_eq!(fs::read_dir(dir.path())?.count(), 0);
        fs::write(&path, b"user edit")?;
        assert!(export(&row, &path, &AtomicBool::new(false), |_| Ok(vec![1; 2048])).is_err());
        assert_eq!(fs::read(path)?, b"user edit");
        Ok(())
    }
    #[test]
    fn secrets_roundtrip() {
        let mut data = protect(&mut b"test credential".to_vec(), true).unwrap();
        assert_ne!(data, b"test credential");
        assert_eq!(protect(&mut data, false).unwrap(), b"test credential");
    }
    #[test]
    fn limits_origins() {
        assert!(origin("http://remote.test").is_err());
        assert!(origin("https://a@b.test").is_err());
        assert!(origin("http://localhost:3000").is_ok());
    }
}
