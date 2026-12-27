//! Opt-in tests against an isolated, local DemoRoom replica set. Drive the
//! real egui panels and worker; inject form values instead of OS file pickers.
use super::*;
use egui::{Pos2, RawInput, Rect, Shape};
use std::{path::PathBuf, thread, time::Instant};

struct Window {
    ctx: egui::Context,
    app: App,
}
impl Window {
    fn new() -> Self {
        let host = std::env::var("DEMOROOM_LIVE_ORIGIN").expect("Use a disposable local server");
        assert!(
            worker::origin(&host)
                .unwrap()
                .starts_with("http://127.0.0.1:")
        );
        Self::at(host)
    }

    fn at(host: String) -> Self {
        let (tx, rx) = mpsc::channel();
        let (events, replies) = mpsc::channel();
        thread::spawn(move || worker::live_worker(rx, events));
        let ctx = egui::Context::default();
        let _ = ctx.run(
            RawInput {
                max_texture_side: Some(4096),
                ..Default::default()
            },
            |_| {},
        );
        let mut app = App::with_worker(&ctx, tx, replies, None, false);
        app.host = host;
        Self { ctx, app }
    }
    fn draw(&mut self, events: Vec<egui::Event>) -> Vec<(String, Pos2)> {
        let input = RawInput {
            max_texture_side: Some(4096),
            screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(1250., 1700.))),
            events,
            ..Default::default()
        };
        let output = self.ctx.run(input, |ctx| self.app.frame(ctx));
        output
            .shapes
            .into_iter()
            .filter_map(|s| {
                if let Shape::Text(t) = s.shape {
                    Some((t.galley.text().to_owned(), t.pos + t.galley.size() * 0.5))
                } else {
                    None
                }
            })
            .collect()
    }
    fn wait(&mut self) -> Vec<(String, Pos2)> {
        let now = Instant::now();
        let mut idle = 0;
        loop {
            let labels = self.draw(vec![]);
            if self.app.busy {
                idle = 0;
                thread::sleep(Duration::from_millis(12));
            } else {
                idle += 1;
            }
            if idle >= 3 {
                return labels;
            }
            assert!(now.elapsed() < Duration::from_secs(40), "Worker timeout");
        }
    }
    fn click(&mut self, label: &str) {
        self.press(label, 0);
    }
    fn press(&mut self, label: &str, index: usize) {
        let labels = self.wait();
        let pos = labels
            .iter()
            .filter(|(t, _)| t == label)
            .nth(index)
            .unwrap_or_else(|| panic!("Missing {label}, status {}", self.app.status))
            .1;
        for pressed in [true, false] {
            self.draw(vec![
                egui::Event::PointerMoved(pos),
                egui::Event::PointerButton {
                    pos,
                    button: egui::PointerButton::Primary,
                    pressed,
                    modifiers: Default::default(),
                },
            ]);
        }
        self.wait();
    }
    fn sees(&mut self, label: &str) {
        assert!(
            self.wait().iter().any(|(t, _)| t.contains(label)),
            "Missing {label}, status {}",
            self.app.status
        );
    }
    fn account(name: &str, tag: &str) -> Self {
        let mut w = Self::new();
        w.click("Create account");
        w.app.username = name.into();
        w.app.email = format!("{name}-{tag}@example.test");
        let pass = format!("c7!Xv2_Ly5^Pq8!{tag}");
        w.app.password = pass.clone();
        w.click("Register");
        assert!(!w.app.register, "{}", w.app.status);
        w.app.password = pass;
        w.press("Sign in", 2);
        assert_eq!(w.app.user, name, "{}", w.app.status);
        assert_ne!(w.app.band, "*");
        w
    }
    fn upload(&mut self, title: &str, file: PathBuf) {
        self.click("↑  Upload demo");
        self.app.page.draft = json!({"title":title,"description":"Sample recording"});
        self.app.page.file = Some(file);
        self.press("Upload demo", 1);
        assert_eq!(self.app.rows.len(), 1, "{}", self.app.status);
        self.sees(title);
    }
    fn open(&mut self, link: &str) {
        let url = format!("{}{link}", self.app.host);
        self.app
            .receive_link(deep_link::DemoLink::parse(&url).unwrap());
        self.wait();
    }
    fn play(&mut self, label: &str) {
        self.click(label);
        assert!(self.app.sound.is_some(), "{}", self.app.status);
        assert!(self.app.duration > 0.0, "Missing duration");
        self.click("Pause");
        assert!(self.app.sound.as_ref().unwrap().1.is_paused());
    }
}
fn tone(name: &str) -> PathBuf {
    let file = std::env::var("DEMOROOM_LIVE_AUDIO").unwrap();
    PathBuf::from(file).join(format!("{name}.mp3"))
}
fn tag() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_micros()
        .to_string()
}

#[test]
fn private_link_requires_confirmation_before_switching_sign_in_servers() {
    let mut window = Window::at("https://known.example.test".into());
    window.app.email = "account@example.test".into();
    window.app.password = "typed password".into();
    let link = format!("https://other.example.test/s/{}", "a".repeat(43));
    window.app.receive_link(deep_link::DemoLink::parse(&link).unwrap());
    window.sees("Use this server");
    assert_eq!(window.app.host, "https://known.example.test");
    assert!(!window.app.busy);
    window.click("Use this server");
    assert_eq!(window.app.host, "https://other.example.test");
    assert!(window.app.email.is_empty());
    assert!(window.app.password.is_empty());
}

#[test]
#[ignore = "Requires disposable server, generated tones and Windows audio output"]
fn creator_listener_guest() {
    let tag = tag();
    let mut owner = Window::account("Creator", &tag);
    let mut listener = Window::account("Listener", &tag);
    let mut other = Window::account("Listener", &format!("{tag}b"));
    let mut guest = Window::new();
    owner.upload("Late Train", tone("mono"));
    owner.click("Late Train");
    owner.play("Play version");
    owner.click("Stop");
    owner.click("Sharing");
    owner.click("Create link");
    owner.click("Create link");
    let id = owner.app.rows[0].id.clone();
    let share = format!("demos/{id}/share");
    let approval = text(&owner.app.page.data[&share], "path").to_owned();
    let public = text(&owner.app.page.data[&share], "listenPath").to_owned();
    assert!(approval.starts_with("/s/") && public.starts_with("/listen/"));
    guest.open(&public);
    guest.play("Play");
    listener.open(&approval);
    listener.click("Request access");
    listener.sees("Approval pending");
    listener.sees(&listener.app.uid.clone());
    other.click("Menu");
    other.click("Sign out");
    other.open(&approval);
    other.sees("Sign in to open the demo");
    other.app.password = format!("c7!Xv2_Ly5^Pq8!{tag}b");
    other.press("Sign in", 1);
    other.click("Request access");
    owner.click("Refresh");
    owner.sees(&listener.app.uid.clone());
    owner.sees(&other.app.uid.clone());
    let list = &owner.app.page.data[&format!("{share}/listeners")];
    let pos = items(list)
        .iter()
        .position(|v| v["id"] == listener.app.uid)
        .unwrap();
    owner.press("Approve", pos);
    listener.click("Back to Shared");
    listener.click("Late Train");
    listener.play("Play");
    listener
        .app
        .page
        .form
        .insert("Comment".into(), "Take one".into());
    listener.click("Fire  0");
    listener.sees("Fire  1");
    listener.sees("Take one");
    listener.click("Attach current time");
    listener.click("Post comment");
    listener.sees("Take one");
    owner.click("Reviews");
    owner.sees("Version 1 · 1 comments");
    owner.click("Start review");
    owner.sees("End review");
    owner.click("Version 1 · 1 comments");
    owner.sees("Take one");
    owner.click("Sets");
    owner.click("New listening set");
    owner.app.page.draft["title"] = json!("Evening");
    owner.click("Late Train");
    owner.click("Save set");
    owner.sees("Evening");
    owner.click("Play set");
    owner.play("Play all");
    owner.app.send(Command::Upload(
        id.clone(),
        tone("stereo"),
        "New mix".into(),
    ));
    owner.wait();
    listener
        .app
        .page
        .form
        .insert("Comment".into(), "Old draft".into());
    listener.click("Post comment");
    listener.play("Play new version");
    listener.click("Reuse draft");
    listener.sees("Old draft");
    listener.sees("No comments yet");
    owner.click("My demos");
    owner.click("Late Train");
    owner.click("Sharing");
    let list = &owner.app.page.data[&format!("{share}/listeners")];
    let pos = items(list)
        .iter()
        .position(|v| v["id"] == listener.app.uid)
        .unwrap();
    owner.press("Remove", pos);
    owner.click("Confirm Remove");
    listener.click("Fire  1");
    listener.sees("This demo is no longer available.");
    assert!(listener.app.sound.is_none());
    listener.click("Back to Shared");
    listener.sees("No demos have been shared with you yet.");
    guest.click("Refresh");
    guest.sees("Version 2");
    owner.press("Disable link", 1);
    owner.click("Confirm Disable link");
    guest.click("Refresh");
    assert!(guest.app.sound.is_none());
    other.open(&approval);
    other.sees("Approval pending");
    owner.click("Menu");
    owner.click("Sign out");
    owner.sees("Sign in");
    assert!(owner.app.rows.is_empty() && owner.app.page.data.is_empty());
}

#[test]
#[ignore = "Requires disposable server and generated tones"]
fn band_membership_and_privacy() {
    let tag = tag();
    let mut owner = Window::account("Lead", &tag);
    let mut member = Window::account("Keys", &tag);
    owner.click("Bands");
    owner
        .app
        .page
        .form
        .insert("Your instruments (comma separated)".into(), "Bass".into());
    owner
        .app
        .page
        .form
        .insert("New band name".into(), "Rain".into());
    owner.click("Create band");
    owner.sees("Rain");
    owner.click("Lineup");
    owner
        .app
        .page
        .form
        .insert("Invite by account ID".into(), member.app.uid.clone());
    owner.click("Invite");
    owner.sees("Invited");
    member.click("Bands");
    member
        .app
        .page
        .form
        .insert("Your instruments (comma separated)".into(), "Piano".into());
    member.click("Accept");
    member.click("Make favourite");
    member.click("Lineup");
    member.click("Share profile");
    member.click("Save membership");
    member.click("Account");
    member
        .app
        .page
        .form
        .insert("Bio".into(), "Session pianist".into());
    member.app.page.form.insert(
        "Instruments (comma separated)".into(),
        "Piano, Synth".into(),
    );
    member.click("Save profile");
    member.sees("Session pianist");
    member.app.request(
        reqwest::Method::PUT,
        "users/profile/photo",
        Value::Null,
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets/1.png")),
    );
    member.wait();
    assert!(
        member.app.page.pictures.contains_key("users/profile/photo"),
        "{}",
        member.app.status
    );
    member.click("Remove photo");
    member.click("Confirm Remove photo");
    assert!(
        !member.app.page.data["users/profile"]["hasPhoto"]
            .as_bool()
            .unwrap_or(false)
    );
    owner.click("Refresh");
    owner.sees("Piano");
    owner.click("Demos");
    owner.upload("Dawn", tone("mono"));
    owner.click("Dawn");
    owner.click("Sharing");
    owner.click("Create link");
    owner.click("Band comments");
    owner
        .app
        .page
        .form
        .insert("Comment".into(), "Bridge at one second".into());
    owner.click("Post comment");
    owner.sees("Bridge at one second");
    member.click("Home");
    member.sees("Dawn");
    member.click("Dawn");
    assert!(
        !member
            .wait()
            .iter()
            .any(|(t, _)| t == "Edit demo" || t == "Sharing")
    );
    member.click("Band comments");
    member.sees("Bridge at one second");
    member.click("Listener feedback");
    member.sees("No comments yet");
    member.click("Versions");
    member.play("Play version");
    owner.click("Bands");
    owner.click("Lineup");
    owner.click("Remove");
    owner.click("Confirm Remove");
    member.click("Refresh");
    assert!(member.app.rows.is_empty());
    assert!(
        member.app.sound.is_none(),
        "Removed workspace is still playing"
    );
}

#[test]
#[ignore = "Requires disposable server, generated tones and Windows audio output"]
fn version_restore_and_saved_release() {
    let tag = tag();
    let mut w = Window::account("Mixer", &tag);
    w.upload("Song", tone("mono"));
    w.click("Song");
    w.click("Edit demo");
    w.app.page.form.insert("Title".into(), "Edited".into());
    w.click("Save changes");
    w.sees("Edited");
    let id = w.app.rows[0].id.clone();
    let first = w.app.rows[0].source["currentVersionId"].clone();
    w.app.send(Command::Upload(
        id.clone(),
        tone("stereo"),
        "Revised".into(),
    ));
    w.wait();
    w.click("Versions");
    w.sees("Revised");
    w.click("Version 1");
    w.click("Restore version");
    w.click("Confirm Restore version");
    w.sees("Version 3");
    assert_eq!(
        w.app.page.version, 3,
        "Restore should select the published version"
    );
    w.play("Play version");
    w.click("Switch to B");
    assert!(w.app.audio_path.ends_with("/versions/2/audio"));
    assert!(w.app.sound.as_ref().unwrap().1.is_paused());
    w.click("Switch to A");
    assert!(w.app.audio_path.ends_with("/versions/3/audio"));
    w.click("Stop");
    w.click("Releases");
    w.click("New release");
    w.app.page.draft = json!({"title":"Setlist","artist":"Test","type":"EP","releaseDate":"2026-01-03","tracks":[{"title":"Early take","demoId":id,"versionId":first}],"crop":{"x":0.5,"y":0.5,"zoom":1}});
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets/1.png");
    w.app.page.pictures.insert(
        "local".into(),
        pictures::texture(&w.ctx, &std::fs::read(&file).unwrap()).unwrap(),
    );
    w.app.page.file = Some(file);
    w.click("Save release");
    w.sees("Setlist");
    w.click("Setlist");
    w.sees("Early take");
    w.play("Play");
    assert!(w.app.audio_path.ends_with("/versions/1/audio"));
    w.click("Stop");
    let row = w
        .app
        .rows
        .iter()
        .find(|r| r.kind == "release")
        .unwrap()
        .clone();
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("release.zip");
    w.app.send(Command::Export(row, file.clone()));
    w.wait();
    let now = Instant::now();
    while !file.exists() && now.elapsed() < Duration::from_secs(8) {
        w.wait();
        thread::sleep(Duration::from_millis(25));
    }
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&file).expect(&w.app.status)).unwrap();
    let mut track = zip.by_index(0).unwrap();
    let mut bytes = vec![];
    std::io::Read::read_to_end(&mut track, &mut bytes).unwrap();
    let tag = id3::Tag::read_from2(Cursor::new(bytes)).unwrap();
    use id3::TagLike;
    assert_eq!(tag.title(), Some("Early take"));
    assert_eq!(tag.pictures().count(), 1);
    w.click("Edit release");
    w.app.page.draft["title"] = json!("Final");
    w.click("Save release");
    w.sees("Final");
    w.click("Edit release");
    w.app.page.draft["revision"] = json!(0);
    w.app.page.draft["title"] = json!("Stale");
    w.click("Save release");
    assert!(w.app.status.contains("Conflict"));
    assert!(w.app.page.creating);
    w.click("Cancel");
    w.click("Refresh");
    w.sees("Final");
    w.click("My demos");
    w.click("Edited");
    w.click("Edit demo");
    w.click("Delete demo");
    w.click("Confirm Delete demo");
    assert!(!w.app.rows.iter().any(|r| r.kind == "demo"));
}

#[test]
#[ignore = "Requires disposable server and generated tones"]
fn sync_and_revoke() {
    // Run the writer in a child with private Windows folders. Never edit
    // process-wide environment variables while other tests might be running.
    if std::env::var_os("DEMOROOM_LIVE_CHILD").is_none() {
        let temp = tempfile::tempdir().unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "live::sync_and_revoke",
                "--ignored",
                "--nocapture",
            ])
            .env("USERPROFILE", temp.path())
            .env("LOCALAPPDATA", temp.path())
            .env("DEMOROOM_LIVE_CHILD", temp.path())
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let root = PathBuf::from(std::env::var_os("DEMOROOM_LIVE_CHILD").unwrap());
    assert_eq!(worker::music(), root.join("Music/DemoRoom"));
    assert_eq!(std::env::var_os("LOCALAPPDATA").unwrap(), root.as_os_str());
    assert!(!root.join("DemoRoom/sync.dat").exists());
    let mut w = Window::account("Sync", &tag());
    w.upload("Local mix", tone("mono"));
    let row = w.app.rows[0].clone();
    let dest = worker::music()
        .join(sync::folder(&row.title, &row.id))
        .join("01.mp3");
    w.click("Local mix");
    w.click("Sync latest mixes");
    let until = Instant::now() + Duration::from_secs(10);
    while w.app.jobs.is_empty() && Instant::now() < until {
        w.wait();
        thread::sleep(Duration::from_millis(30));
    }
    assert!(dest.exists(), "Sync failed: {:?}", w.app.jobs);
    let old = std::fs::read(&dest).unwrap();
    w.app.send(Command::Upload(
        row.id.clone(),
        tone("stereo"),
        "New".into(),
    ));
    w.wait();
    let until = Instant::now() + Duration::from_secs(10);
    while Instant::now() < until && !std::fs::read(&dest).is_ok_and(|new| new != old) {
        thread::sleep(Duration::from_millis(40));
    }
    assert_ne!(old.len(), std::fs::metadata(&dest).unwrap().len() as usize);
    w.click("Stop sync");
    let until = Instant::now() + Duration::from_secs(5);
    while !w.app.jobs.is_empty() && Instant::now() < until {
        w.wait();
        thread::sleep(Duration::from_millis(30));
    }
    assert!(w.app.jobs.is_empty() && dest.exists());
}
