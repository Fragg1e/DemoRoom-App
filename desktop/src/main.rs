#![windows_subsystem = "windows"]
mod listening;
#[cfg(test)]
mod live;
mod sync;
mod worker;
use eframe::egui::{self, ViewportCommand as View};
use rodio::{Decoder, OutputStream, Sink};
use std::{
    io::Cursor,
    rc::Rc,
    sync::mpsc::{self, Receiver, Sender},
    time::Duration,
};
use tray_icon::{
    Icon, TrayIcon, TrayIconBuilder,
    menu::{Menu, MenuEvent, MenuItem},
};
use worker::{Command, Event, Row};

mod community;
mod deep_link;
mod design;
mod pages;
mod panels;
mod pictures;
use design::*;
use eframe::egui::{Align, Button, Layout, TextEdit, Ui, vec2};
use pages::*;
use rodio::Source;
use serde_json::{Value, json};
fn metadata_path(path: &str) -> Option<&str> {
    if path.starts_with("demos/") {
        path.split_once("/versions/").map(|(p, _)| p)
    } else {
        path.rsplit_once("/audio/").map(|(p, _)| p)
    }
}
fn show(ctx: &egui::Context) {
    ctx.send_viewport_cmd(View::Visible(true));
    ctx.send_viewport_cmd(View::Minimized(false));
    ctx.send_viewport_cmd(View::Focus);
    ctx.request_repaint();
}
fn tray(ctx: egui::Context) -> anyhow::Result<TrayIcon> {
    let mark = icon();
    let menu = Menu::new();
    let open = MenuItem::new("Open DemoRoom", true, None);
    let quit = MenuItem::new("Quit and stop sync", true, None);
    menu.append_items(&[&open, &quit])?;
    let open_id = open.id().clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        show(&ctx);
        if event.id != open_id {
            ctx.data_mut(|d| d.insert_temp(egui::Id::new("quit"), true));
        }
    }));
    Ok(TrayIconBuilder::new()
        .with_tooltip("DemoRoom")
        .with_menu(Box::new(menu))
        .with_icon(Icon::from_rgba(mark.rgba, mark.width, mark.height)?)
        .build()?)
}
struct App {
    tx: Sender<Command>,
    rx: Receiver<Event>,
    tray: Option<TrayIcon>,
    busy: bool,
    quitting: bool,
    host: String,
    email: String,
    password: String,
    user: String,
    status: String,
    query: String,
    tab: usize,
    rows: Rc<[Row]>,
    jobs: Vec<(String, String, String)>,
    selected: String,
    note: String,
    sound: Option<(OutputStream, Sink)>,
    playing: String,
    pending: String,
    audio_path: String,
    audio_public_origin: Option<String>,
    focused: bool,
    dark: bool,
    favourite: String,
    seek: Option<u64>,
    comparing: bool,
    duration: f32,
    art: Art,
    page: Page,
    bands: Value,
    uid: String,
    sort: usize,
    band: String,
    register: bool,
    username: String,
    queue: std::collections::VecDeque<(String, String)>,
    incoming_link: Option<deep_link::DemoLink>,
    smoke: bool,
}
impl App {
    fn new(ctx: &egui::Context) -> Self {
        let (tx, commands) = mpsc::channel();
        let (events, rx) = mpsc::channel();
        let smoke = std::env::args().any(|a| a == "--smoke");
        if !smoke {
            std::thread::spawn(move || {
                if let Err(e) = worker::worker(commands, events.clone()) {
                    let _ = events.send(Event::Message(e.to_string()));
                }
            });
        }
        Self::with_worker(ctx, tx, rx, tray(ctx.clone()).ok(), smoke)
    }
    fn with_worker(
        ctx: &egui::Context,
        tx: Sender<Command>,
        rx: Receiver<Event>,
        tray: Option<TrayIcon>,
        smoke: bool,
    ) -> Self {
        setup(ctx);
        Self {
            tx,
            rx,
            tray,
            busy: false,
            quitting: false,
            host: "http://localhost:3000".into(),
            email: String::new(),
            password: String::new(),
            user: String::new(),
            status: String::new(),
            query: String::new(),
            tab: 0,
            rows: Rc::default(),
            jobs: vec![],
            selected: String::new(),
            note: String::new(),
            sound: None,
            playing: String::new(),
            pending: String::new(),
            audio_path: String::new(),
            audio_public_origin: None,
            focused: false,
            dark: false,
            favourite: String::new(),
            seek: None,
            comparing: false,
            duration: 0.,
            art: Art::new(ctx),
            page: Page::default(),
            bands: Value::Null,
            uid: String::new(),
            sort: 0,
            band: String::new(),
            register: false,
            username: String::new(),
            queue: Default::default(),
            incoming_link: None,
            smoke,
        }
    }
    fn send(&mut self, cmd: Command) {
        if self.busy {
            return;
        }
        if matches!(cmd, Command::Login(..)) {
            self.sound = None;
            self.queue.clear();
            self.audio_path.clear();
        }
        if matches!(cmd, Command::Stream(..) | Command::Guest(_, _, true)) {
            self.seek = None;
            self.comparing = false;
        }

        if matches!(cmd, Command::Refresh) {
            self.page.data.clear();
            self.page.form.remove("loading");
        }
        self.busy = true;
        self.status.clear();
        if self.tx.send(cmd).is_err() {
            self.busy = false;
            self.status = "Restart DemoRoom to reconnect.".into();
        }
    }
    fn quit(&mut self, ctx: &egui::Context) {
        if !self.quitting {
            self.quitting = true;
            self.sound = None;
            if self.tx.send(Command::Quit).is_err() {
                ctx.send_viewport_cmd(View::Close);
            }
        }
    }
    fn play(&mut self, path: &str, bytes: Vec<u8>) -> anyhow::Result<()> {
        let (stream, handle) = OutputStream::try_default()?;
        let sink = Sink::try_new(&handle)?;
        let audio: Box<dyn Source<Item = i16> + Send> =
            if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
                Box::new(listening::Listening::new(bytes)?)
            } else {
                Box::new(Decoder::new(Cursor::new(bytes))?)
            };
        self.duration = audio.total_duration().map_or(0., |d| d.as_secs_f32());
        self.playing = self.pending.clone();
        let previous = self
            .sound
            .as_ref()
            .filter(|_| metadata_path(&self.audio_path) == metadata_path(path))
            .map(|(_, old)| (old.get_pos(), old.is_paused()));
        if self.comparing && previous.is_none_or(|(_, paused)| paused) {
            sink.pause();
        }
        sink.append(audio);
        if self.comparing
            && let Some((position, _)) = previous
        {
            let _ = sink.try_seek(position);
        }
        self.sound = Some((stream, sink));
        Ok(())
    }
    fn login(&mut self, ui: &mut Ui) {
        self.art.jacket(
            ui,
            if self.register {
                "Join DemoRoom"
            } else if self.incoming_link.is_some() {
                "Sign in to open the demo"
            } else {
                "Sign in"
            },
            |ui| {
                if ui
                    .button(if self.register {
                        "Back to sign in"
                    } else {
                        "Create account"
                    })
                    .clicked()
                {
                    self.register = !self.register;
                    self.password.clear();
                }
            },
        );
        ui.vertical_centered(|ui| {
            let w = ui.available_width().min(440.);
            ui.allocate_ui_with_layout(vec2(w, 0.), Layout::top_down(Align::Min), |ui| {
                ui.set_width(w);
                if let Some(link) = &self.incoming_link {
                    ui.label(format!("DemoRoom server {}", link.origin));
                    if ui.button("Cancel opening demo").clicked() {
                        self.incoming_link = None;
                        return;
                    }
                    if worker::origin(&self.host).ok().as_deref() != Some(&link.origin) {
                        ui.label("Confirm you recognize this server before entering account details.");
                        if ui.button("Use this server").clicked() {
                            self.host = link.origin.clone();
                            self.email.clear();
                            self.password.clear();
                        }
                        return;
                    }
                } else {
                    field(ui, "DemoRoom server", &mut self.host);
                }
                if self.register {
                    field(ui, "Username", &mut self.username);
                }
                field(ui, "Email", &mut self.email);
                let label = ui.label("Password");
                let enter = ui
                    .add(
                        TextEdit::singleline(&mut self.password)
                            .margin(egui::Margin::symmetric(10, 11))
                            .password(true)
                            .desired_width(w),
                    )
                    .labelled_by(label.id)
                    .lost_focus()
                    && ui.input(|i| i.key_pressed(egui::Key::Enter));
                if ui
                    .add_sized(
                        [w, 48.],
                        action(if self.register { "Register" } else { "Sign in" }),
                    )
                    .clicked()
                    || enter
                {
                    let pass = std::mem::take(&mut self.password);
                    self.send(if self.register {
                        Command::Register(
                            self.host.clone(),
                            self.username.clone(),
                            self.email.clone(),
                            pass,
                        )
                    } else {
                        Command::Login(self.host.clone(), self.email.clone(), pass)
                    });
                }
                ui.weak("Use HTTPS for a hosted server. Your password is never saved.");
                if let Ok(origin) = worker::origin(&self.host) {
                    ui.hyperlink_to("Open web login", format!("{origin}/login"));
                    if self.register {
                        ui.hyperlink_to("Privacy notice", format!("{origin}/privacy"));
                    }
                }
            });
        });
    }
    fn library(&mut self, ui: &mut Ui) {
        let demo = self.tab == 0;
        let name = items(&self.bands)
            .iter()
            .find(|b| b["_id"] == self.band && b["personal"] != true)
            .map(|b| text(b, "name"))
            .unwrap_or("My demos");
        let title = if !demo {
            "Releases"
        } else if self.band == "*" {
            "All demos"
        } else {
            name
        };
        let create = ui
            .horizontal(|ui| {
                let width = ui.available_width();
                ui.allocate_ui_with_layout(
                    vec2((width - 176.).max(40.), 44.),
                    Layout::left_to_right(Align::Center),
                    |ui| {
                        ui.add(
                            egui::Label::new(bold(title, if width > 600. { 36. } else { 24. }))
                                .truncate(),
                        )
                        .on_hover_text(title);
                    },
                );
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.add(action(if demo {
                        "↑  Upload demo"
                    } else {
                        "New release"
                    }))
                    .clicked()
                })
                .inner
            })
            .inner;
        ui.add_space(12.);
        if create && !self.page.creating {
            self.page.new_item(demo, &self.bands, &self.band);
            self.selected.clear();
        }
        if self.page.creating {
            self.editor(ui);
            return;
        }
        let w = ui.available_width();
        ui.horizontal_wrapped(|ui| {
            ui.add(
                TextEdit::singleline(&mut self.query)
                    .margin(egui::Margin::symmetric(12, 12))
                    .hint_text(if w > 720. {
                        "Search by title or workspace"
                    } else {
                        "Search demos"
                    })
                    .desired_width((w - 450.).max(125.)),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let names = ["Newest first", "Oldest first", "Title A–Z", "Title Z–A"];
                egui::ComboBox::from_id_salt("sort")
                    .selected_text(names[self.sort])
                    .show_ui(ui, |ui| {
                        for (i, t) in names.iter().enumerate() {
                            ui.selectable_value(&mut self.sort, i, *t);
                        }
                    });
                if w > 660. {
                    workspace(ui, &self.bands, &mut self.band, true);
                }
                if w > 510. && ui.button("Refresh").clicked() {
                    self.send(Command::Refresh);
                }
            });
        });
        if w <= 660. {
            ui.horizontal_wrapped(|ui| {
                workspace(ui, &self.bands, &mut self.band, true);
                if w <= 510. && ui.button("Refresh").clicked() {
                    self.send(Command::Refresh);
                }
            });
        }
        let query = self.query.to_lowercase();
        // Keep a shared snapshot while drawing so row actions can mutate the UI.
        let rows = Rc::clone(&self.rows);
        let mut matches: Vec<_> = rows
            .iter()
            .filter(|r| {
                demo == (r.kind == "demo")
                    && (self.band.is_empty() || self.band == "*" || r.band == self.band)
                    && (query.is_empty()
                        || format!("{} {}", r.group, r.title)
                            .to_lowercase()
                            .contains(&query))
            })
            .collect();
        match self.sort {
            0 => matches.sort_by_key(|r| std::cmp::Reverse(r.updated_at())),
            1 => matches.sort_by_key(|r| r.updated_at()),
            2 => matches.sort_by_cached_key(|r| r.title.to_lowercase()),
            _ => matches.sort_by_cached_key(|r| std::cmp::Reverse(r.title.to_lowercase())),
        }
        if matches.is_empty() {
            ui.label("No matching recordings.");
        }
        ui.separator();
        for row in matches {
            let active = self.jobs.iter().any(|(id, _, _)| *id == row.id);
            ui.push_id(&row.id, |ui| self.row(ui, row, active));
            ui.separator();
        }
    }
    fn row(&mut self, ui: &mut Ui, row: &Row, active: bool) {
        let w = ui.available_width();
        let wide = w >= 840.;
        let size = if wide { 56. } else { 52. };
        let title = if row.title.is_empty() {
            "Untitled"
        } else {
            &row.title
        };
        let meta = if row.kind == "demo" {
            format!("{} · {}", row.detail, date(&row.info))
        } else {
            row.detail.clone()
        };
        let access = if row.kind == "demo" {
            sharing(&row.info)
        } else {
            &row.group
        };
        let open = self.selected == row.id;
        let mut toggle = false;
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = if wide { 23. } else { 9. };
            self.art.sleeve(ui, &row.id, size);
            let play = ui
                .add_enabled(
                    !row.tracks.is_empty(),
                    Button::new("▶")
                        .min_size(vec2(44., 44.))
                        .corner_radius(22)
                        .fill(ui.visuals().panel_fill)
                        .stroke(egui::Stroke::new(1_f32, ui.visuals().text_color())),
                )
                .on_hover_text(format!("Play {title}"));
            play.widget_info(|| {
                egui::WidgetInfo::labeled(
                    egui::WidgetType::Button,
                    !row.tracks.is_empty(),
                    format!("Play {title}"),
                )
            });
            if play.clicked() {
                self.play_tracks(row);
            }
            ui.vertical(|ui| {
                ui.set_width(if wide { w - 711. } else { w - 181. });
                ui.spacing_mut().item_spacing.y = 2.;
                if wide {
                    ui.add_space(if active || self.band == "*" && row.kind == "demo" {
                        2.
                    } else {
                        14.
                    });
                }
                toggle = ui
                    .add(
                        egui::Label::new(bold(title, if wide { 21. } else { 20. }))
                            .truncate()
                            .sense(egui::Sense::click()),
                    )
                    .clicked();
                if active || self.band == "*" && row.kind == "demo" {
                    ui.add(
                        egui::Label::new(mono(format!(
                            "{}{}",
                            row.group,
                            if active { " · Sync on" } else { "" }
                        )))
                        .truncate(),
                    );
                }
                if !wide {
                    ui.label(mono(&meta));
                    ui.label(mono(access));
                }
            });
            if wide {
                ui.add(egui::Separator::default().shrink(24.));
                ui.add_sized([202., 24.], egui::Label::new(mono(&meta)).truncate());
                ui.add(egui::Separator::default().shrink(24.));
                access_label(ui, access, row.kind == "demo");
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                toggle |= {
                    let r = ui
                        .add(
                            Button::new(if open { "Close" } else { "•••" })
                                .min_size(vec2(44., 44.))
                                .fill(ui.visuals().panel_fill),
                        )
                        .on_hover_text(format!("Details for {title}"));
                    r.widget_info(|| {
                        egui::WidgetInfo::labeled(
                            egui::WidgetType::Button,
                            true,
                            format!("Details for {title}"),
                        )
                    });
                    r.clicked()
                };
            });
        });
        if toggle {
            self.selected = if open { String::new() } else { row.id.clone() };
            self.note.clear();
            self.page = Page::default();
        }
        if self.selected != row.id {
            return;
        }
        self.details(ui, row);
        if row.kind == "demo" {
            ui.horizontal_wrapped(|ui| {
                ui.add(
                    egui::TextEdit::singleline(&mut self.note)
                        .hint_text("What changed?")
                        .char_limit(2000),
                );
                if ui
                    .add_enabled(!self.note.trim().is_empty(), action("Upload new mix…"))
                    .clicked()
                    && let Some(path) = pages::pick(true)
                {
                    let note = self.note.clone();
                    self.send(Command::Upload(row.id.clone(), path, note));
                }
            });
        }
        ui.horizontal_wrapped(|ui| {
            if ui.button("Sync latest mixes").clicked() {
                self.send(Command::Follow(row.clone(), true));
            }
            if row.kind == "release" && ui.button("Sync saved mixes").clicked() {
                self.send(Command::Follow(row.clone(), false));
            }
            if active && ui.button("Stop sync").clicked() {
                self.send(Command::Stop(row.id.clone()));
            }
        });
        ui.weak("Sync continues after sign-out. Latest follows new uploads. Saved follows the release editor.");
    }
    fn sync_panel(&mut self, ui: &mut egui::Ui) {
        self.art.jacket(ui, "Music folder", |ui| {
            if ui.add(action("Check now")).clicked() {
                let _ = self.tx.send(Command::Check);
            }
        });
        ui.label("DemoRoom checks every 30 seconds. Closing the window keeps sync running in the system tray.");
        ui.horizontal(|ui| {
            if ui.button("Open music folder").clicked() {
                let dir = worker::music();
                if std::fs::create_dir_all(&dir)
                    .and_then(|_| std::process::Command::new("explorer.exe").arg(dir).spawn())
                    .is_err()
                {
                    self.status = "Could not open Music.".into();
                }
            }
        });
        ui.label("Spotify   /   Add this folder as a Local Files source.");
        ui.label("Apple Music   /   Turn off copying into the media folder, then import the MP3s in place.");
        ui.weak(
            "Players may cache audio. New files may need importing. Stop sync leaves local copies.",
        );
        ui.separator();
        if self.jobs.is_empty() {
            ui.label("Open a demo or release to start syncing.");
        }
        for (id, title, status) in self.jobs.clone() {
            ui.group(|ui| {
                ui.heading(title);
                ui.label(status);
                if ui
                    .button(if self.user.is_empty() {
                        "Forget locally"
                    } else {
                        "Stop sync"
                    })
                    .clicked()
                {
                    self.send(Command::Stop(id));
                }
            });
        }
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        ctx.request_repaint_after(Duration::from_millis(250));
        if self.smoke {
            ctx.send_viewport_cmd(View::Close);
        }
        if ctx
            .data_mut(|d| d.remove_temp::<bool>(egui::Id::new("quit")))
            .unwrap_or_default()
        {
            self.quit(ctx);
        }
        if ctx.input(|i| i.viewport().close_requested()) && !self.quitting && !self.smoke {
            ctx.send_viewport_cmd(View::CancelClose);
            if self.tray.is_some() {
                ctx.send_viewport_cmd(View::Visible(false));
            } else {
                self.quit(ctx);
            }
        }
        if !self.busy
            && !self.quitting
            && let Some(link) = deep_link::take()
        {
            self.receive_link(link);
            show(ctx);
        }
        self.frame(ctx);
    }
}
impl App {
    fn receive_link(&mut self, link: deep_link::DemoLink) {
        if !link.listen_only()
            && !self.user.is_empty()
            && worker::origin(&self.host).ok().as_deref() != Some(&link.origin)
        {
            self.status = format!("Sign out to open the demo on {}.", link.origin);
        }
        self.incoming_link = Some(link);
    }

    fn open_incoming_link(&mut self) {
        let Some(link) = &self.incoming_link else {
            return;
        };
        if !link.listen_only() {
            if self.user.is_empty() {
                self.tab = 0;
                return;
            }
            if worker::origin(&self.host).ok().as_deref() != Some(&link.origin) {
                return;
            }
        }
        let link = self.incoming_link.take().unwrap();
        let public_origin = link.listen_only().then_some(link.origin);
        self.tab = 7;
        self.sound = None;
        self.queue.clear();
        self.audio_path.clear();
        self.page = Page {
            target: link.path,
            public_origin,
            ..Page::default()
        };
        self.status.clear();
    }

    fn frame(&mut self, ctx: &egui::Context) {
        while let Ok(event) = self.rx.try_recv() {
            match event {
                Event::Picture(path, bytes) => match pictures::texture(ctx, &bytes) {
                    Ok(pic) => {
                        self.page.pictures.insert(path, pic);
                    }
                    Err(e) => self.status = e.to_string(),
                },
                Event::Favourite(id) => {
                    self.favourite = id.clone();
                    self.band = id;
                }
                Event::Registered => self.register = false,
                Event::Revoked(path) => {
                    if self.audio_path.starts_with(&format!("{path}/")) {
                        self.sound = None;
                        self.queue.clear();
                        self.audio_path.clear();
                    }
                    if self.page.target == path {
                        self.page.form.remove("Comment");
                        self.page.earlier_draft = None;
                        self.page.edit.clear();
                        self.page.reply.clear();
                        self.page.data.clear();
                        self.page.pictures.clear();
                        self.page.form.insert("loading".into(), path);
                        self.status = "This demo is no longer available.".into();
                    }
                }
                Event::Data(path, v) => {
                    if self.busy || path == self.page.target {
                        if v["denied"] == true {
                            self.status.clear();
                        }
                        if self.page.target == path
                            && path.starts_with("shared/")
                            && self
                                .page
                                .data
                                .get(&path)
                                .is_some_and(|old| old["versionNumber"] != v["versionNumber"])
                        {
                            self.page.data.clear();
                            self.page.pictures.clear();
                            self.page.form.remove("loading");
                        }
                        self.page.receive(path, v);
                    }
                }
                Event::ReactionsChanged(resource) => {
                    // A reaction only changes this resource. Keep any unsent comment or reply.
                    self.page.data.remove(&resource);
                    self.page.form.remove("loading");
                }
                Event::Saved(result) => {
                    if result.get("favouriteBandId").is_some() {
                        self.favourite = text(&result, "favouriteBandId").into();
                    }
                    self.page.saved(result);
                    self.status = "Saved".into();
                }
                Event::Library(user, uid, bands, rows) => {
                    if self.uid != uid {
                        self.sound = None;
                        self.queue.clear();
                        self.audio_path.clear();
                        self.page = Page::default();
                    }
                    if let Some(api) = metadata_path(&self.audio_path)
                        && let Some(id) = api.strip_prefix("demos/")
                        && !rows.iter().any(|r| r.kind == "demo" && r.id == id)
                    {
                        self.sound = None;
                        self.audio_path.clear();
                        self.queue.clear();
                    }
                    if !self.selected.is_empty() && !rows.iter().any(|r| r.id == self.selected) {
                        self.selected.clear();
                        self.page = Page::default();
                        self.note.clear();
                    }
                    self.uid = uid;
                    if self.band.is_empty()
                        || self.band != "*" && !items(&bands).iter().any(|b| b["_id"] == self.band)
                    {
                        self.band = personal(&bands);
                    }
                    self.bands = bands;
                    self.user = user;
                    self.rows = rows.into();
                }
                Event::SignedOut => {
                    self.user.clear();
                    self.uid.clear();
                    self.page = Page::default();
                    self.band.clear();
                    self.bands = Value::Null;
                    self.tab = 0;
                    self.query.clear();
                    self.queue.clear();
                    self.audio_path.clear();
                    self.favourite.clear();
                    self.playing.clear();
                    self.pending.clear();
                    self.rows = Rc::default();
                    self.status.clear();
                    self.sound = None;
                    self.selected.clear();
                    self.note.clear();
                }
                Event::Status(jobs) => self.jobs = jobs,
                Event::Done => self.busy = false,
                Event::Message(s) => self.status = s,
                Event::Published(version) => {
                    self.note.clear();
                    self.page.version = version;
                    self.page.mixes = [0, 0];
                    self.page.section = 0;
                    self.status = format!("Version {version} published.");
                    self.page.data.clear();
                    self.page.form.remove("loading");
                }
                Event::Sound(path, bytes) => {
                    if self.play(&path, bytes).is_err() {
                        self.status = "Could not play this recording.".into();
                        self.queue.clear();
                    } else {
                        if let ["demos", id, "versions", version, "audio"] =
                            path.split('/').collect::<Vec<_>>().as_slice()
                            && let Some(row) = self.rows.iter().find(|r| r.id == *id)
                            && let Some(seconds) = items(&row.source["versions"])
                                .iter()
                                .find(|v| v["versionNumber"].as_u64() == version.parse().ok())
                                .and_then(|v| v["durationSeconds"].as_f64())
                            && seconds > 0.
                        {
                            self.duration = seconds as f32;
                        }
                        self.audio_path = path;
                        self.audio_public_origin = self.page.public_origin.clone();
                        if let Some(t) = self.seek.take()
                            && let Some((_, sink)) = &self.sound
                        {
                            let _ = sink.try_seek(Duration::from_secs(t));
                        }
                    }
                }
                Event::Quit => ctx.send_viewport_cmd(View::Close),
            }
        }
        if !self.busy && !self.quitting {
            self.open_incoming_link();
        }
        let focused = ctx.input(|i| i.focused);
        if focused && !self.focused && !self.busy {
            if self.sound.is_some()
                && let Some(api) = metadata_path(&self.audio_path)
            {
                let _ = self.tx.send(Command::Recheck(
                    self.audio_public_origin.clone(),
                    api.into(),
                ));
            }
            if self.tab == 7 {
                self.page.data.clear();
                self.page.form.remove("loading");
            }
        }
        self.focused = focused;
        self.panels(ctx);
    }
}
fn main() -> eframe::Result {
    use windows_sys::Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, GetLastError},
        System::Threading::CreateMutexW,
    };
    let launch = std::env::args()
        .nth(1)
        .and_then(|input| deep_link::DemoLink::parse(&input).map(|link| (input, link)));
    let name: Vec<u16> = "Local\\DemoRoomDesktop\0".encode_utf16().collect();
    // Keep the handle alive until exit so two workers never publish into the same folder.
    unsafe {
        if CreateMutexW(std::ptr::null(), 0, name.as_ptr()).is_null()
            || GetLastError() == ERROR_ALREADY_EXISTS
        {
            if let Some((input, _)) = launch {
                let _ = deep_link::forward(&input);
            }
            return Ok(());
        }
    }
    let registration = if std::env::args().any(|arg| arg == "--smoke") {
        Ok(())
    } else {
        deep_link::register()
    };
    let opts = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_icon(icon())
            .with_inner_size([1180., 860.])
            .with_min_inner_size([390., 420.]),
        ..Default::default()
    };
    eframe::run_native(
        "DemoRoom",
        opts,
        Box::new(move |cc| {
            let mut app = App::new(&cc.egui_ctx);
            if let Err(error) = registration {
                app.status = error.to_string();
            }
            if let Some((_, link)) = launch {
                app.receive_link(link);
            }
            Ok(Box::new(app))
        }),
    )
}
