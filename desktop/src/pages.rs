use super::*;
use reqwest::Method;
use std::{collections::HashMap, path::PathBuf};
pub fn items(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub fn personal(bands: &Value) -> String {
    items(bands)
        .iter()
        .find(|b| b["personal"] == true)
        .map_or("*".into(), |b| text(b, "_id").into())
}
pub fn field(ui: &mut Ui, label: &str, v: &mut String) {
    let l = ui.label(label);
    let edit = if matches!(label, "Description" | "Bio" | "Comment") {
        TextEdit::multiline(v).desired_rows(3)
    } else {
        TextEdit::singleline(v)
    };
    ui.add(
        edit.margin(egui::Margin::symmetric(10, 11))
            .desired_width(ui.available_width()),
    )
    .labelled_by(l.id);
}
pub fn date(v: &Value) -> String {
    let d = text(v, "updatedAt");
    let Some(day) = d.get(..10) else {
        return String::new();
    };
    let parts: Vec<_> = day.split('-').collect();
    if let [y, m, d] = parts.as_slice() {
        let months = [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
        ];
        if let Ok(n @ 1..=12) = m.parse::<usize>() {
            return format!("{} {}, {y}", months[n - 1], d.trim_start_matches('0'));
        }
    }
    String::new()
}
pub fn workspace(ui: &mut Ui, bands: &Value, current: &mut String, all: bool) {
    let name = |b: &Value| {
        if b["personal"] == true {
            "Personal".to_string()
        } else {
            text(b, "name").to_owned()
        }
    };
    let selected = items(bands)
        .iter()
        .find(|b| b["_id"] == *current)
        .map(name)
        .unwrap_or(if all { "All workspaces" } else { "Destination" }.into());
    egui::ComboBox::from_id_salt("workspace")
        .width(145.)
        .truncate()
        .selected_text(selected)
        .show_ui(ui, |ui| {
            if all {
                ui.selectable_value(current, "*".into(), "All workspaces");
            }
            for b in items(bands) {
                ui.selectable_value(current, text(b, "_id").into(), name(b));
            }
        });
}
#[derive(Default)]
pub struct Page {
    pub public_origin: Option<String>,
    pub earlier_draft: Option<String>,
    pub mixes: [u64; 2],
    pub thread: String,
    pub inspect: String,
    pub pictures: HashMap<String, egui::TextureHandle>,
    pub requested: std::collections::HashSet<String>,
    pub creating: bool,
    pub draft: Value,
    pub dest: String,
    pub file: Option<PathBuf>,
    pub data: HashMap<String, Value>,
    pub form: HashMap<String, String>,
    pub confirm: String,
    pub section: usize,
    pub version: u64,
    pub member: String,
    pub target: String,
    pub reply: String,
    pub edit: String,
    pub attach: bool,
    pub receipt: Value,
}
impl Page {
    pub fn receive(&mut self, path: String, v: Value) {
        self.data.insert(path, v);
    }
    pub fn saved(&mut self, v: Value) {
        self.data.clear();
        self.form.clear();
        self.pictures.clear();
        self.requested.clear();
        self.creating = false;
        self.draft = Value::Null;
        self.file = None;
        self.confirm.clear();
        self.reply.clear();
        self.edit.clear();
        self.inspect.clear();
        self.attach = false;
        self.receipt = v;
    }
    pub fn new_item(&mut self, demo: bool, bands: &Value, band: &str) {
        *self = Self::default();
        self.creating = true;
        self.dest = if band == "*" {
            personal(bands)
        } else {
            band.into()
        };
        self.draft = if demo {
            json!({"title":"","description":""})
        } else {
            json!({"type":"Single","artist":"","title":"","releaseDate":"","tracks":[]})
        };
    }
    pub fn input(&mut self, ui: &mut Ui, label: &str, initial: &str) -> String {
        let v = self
            .form
            .entry(label.into())
            .or_insert_with(|| initial.into());
        field(ui, label, v);
        v.clone()
    }
    pub fn confirm(&mut self, ui: &mut Ui, label: &str, id: &str) -> bool {
        let key = format!("{label}/{id}");
        if self.confirm == key {
            if ui.button(format!("Confirm {label}")).clicked() {
                self.confirm.clear();
                return true;
            }
            if ui.button("Cancel").clicked() {
                self.confirm.clear();
            }
        } else if ui.button(label).clicked() {
            self.confirm = key;
        }
        false
    }
}
pub fn pick(audio: bool) -> Option<PathBuf> {
    if audio {
        rfd::FileDialog::new()
            .add_filter("MP3", &["mp3"])
            .pick_file()
    } else {
        rfd::FileDialog::new()
            .add_filter("Photo", &["jpg", "jpeg", "png", "webp"])
            .pick_file()
    }
}
impl App {
    pub fn get(&mut self, ui: &mut Ui, path: &str) -> Option<Value> {
        if let Some(value) = self.page.data.get(path) {
            return Some(value.clone());
        }
        if !self.busy
            && (self.page.form.get("loading").is_none_or(|p| p != path)
                || ui.button("Retry").clicked())
        {
            self.page.form.insert("loading".into(), path.into());
            if let Some(origin) = &self.page.public_origin {
                self.send(Command::Guest(origin.clone(), path.into(), false));
            } else {
                self.request(Method::GET, path, Value::Null, None);
            }
        }
        None
    }
    pub fn request(&mut self, method: Method, path: &str, body: Value, file: Option<PathBuf>) {
        self.send(Command::Request {
            method,
            path: path.into(),
            body,
            file,
        });
    }
    pub fn write(&mut self, method: Method, path: &str, body: Value) {
        self.request(method, path, body, None);
    }
    pub fn copy(&self, ui: &mut Ui, path: &str, label: &str) {
        if !path.is_empty()
            && ui.button(label).clicked()
            && let Ok(host) = worker::origin(&self.host)
        {
            ui.ctx().copy_text(format!("{host}{path}"));
        }
    }
    pub fn editor(&mut self, ui: &mut Ui) {
        let demo = self.tab == 0;
        let editing = self.page.draft["_id"].is_string();
        ui.horizontal_wrapped(|ui| {
            ui.heading(if demo {
                "Upload demo"
            } else {
                "Release details"
            });
            if ui.button("Cancel").clicked() {
                self.page = Page::default();
            }
        });
        if !self.page.creating {
            return;
        }
        if !editing {
            workspace(ui, &self.bands, &mut self.page.dest, false);
        }
        if self.page.dest == "*" && ui.button("Create personal workspace").clicked() {
            self.write(Method::PUT, "bands/personal", json!({}));
        }
        if !demo {
            self.artwork(ui);
        }
        let mut history_request = None;
        let draft = &mut self.page.draft;
        for (key, label) in [
            ("title", "Title"),
            ("description", "Description"),
            ("artist", "Artist"),
            ("releaseDate", "Release date (YYYY-MM-DD)"),
        ] {
            if draft[key].is_string() {
                let mut v = text(draft, key).to_owned();
                field(ui, label, &mut v);
                draft[key] = json!(v);
            }
        }
        if !demo {
            ui.horizontal(|ui| {
                for kind in ["Single", "EP", "Album"] {
                    ui.selectable_value(&mut draft["type"], json!(kind), kind);
                }
            });
            let tracks = draft["tracks"].as_array_mut().unwrap();
            let mut remove = None;
            for i in 0..tracks.len() {
                ui.push_id(i,|ui|{ui.horizontal_wrapped(|ui|{
 ui.label(mono(format!("{:02}",i+1)));
 let mut title=text(&tracks[i],"title").to_string();ui.text_edit_singleline(&mut title);tracks[i]["title"]=json!(title);
 let selected=self.rows.iter().find(|r|r.id==tracks[i]["demoId"]).map(|r|r.title.as_str()).unwrap_or("Select demo");
 egui::ComboBox::from_id_salt("demo").selected_text(selected).show_ui(ui,|ui|{
 if ui.button("No demo").clicked(){tracks[i]=json!({"title":tracks[i]["title"]});}
 for r in self.rows.iter().filter(|r|r.band==self.page.dest&&r.kind=="demo"){
 if ui.button(&r.title).clicked(){tracks[i]=json!({"title":r.title,"demoId":r.id,"versionId":r.source["currentVersionId"]});}
 }
 });
 if let Some(r)=self.rows.iter().find(|r|r.id==tracks[i]["demoId"]){
 let history=format!("demos/{}/versions",r.id);
 let versions=if let Some(full)=self.page.data.get(&history){items(full)}else{
 if r.source["partial"]==true&&ui.button("Show all mixes").clicked(){history_request=Some(history);}
 items(&r.source["versions"])
 };
 let n=versions.iter().find(|v|v["_id"]==tracks[i]["versionId"]).map(|v|format!("Version {}",v["versionNumber"])).unwrap_or("Select mix".into());
 egui::ComboBox::from_id_salt("version").selected_text(n).show_ui(ui,|ui|{for v in versions{ui.selectable_value(&mut tracks[i]["versionId"],v["_id"].clone(),format!("Version {}",v["versionNumber"]));}});
 }
 if i>0&&ui.button("Move up").clicked(){tracks.swap(i,i-1);}
 if ui.button("Remove").clicked(){remove=Some(i);}
 });});
            }
            if let Some(i) = remove {
                tracks.remove(i);
            }
            if ui.button("Add track").clicked() {
                tracks.push(json!({"title":""}));
            }
        }
        if let Some(path) = history_request {
            self.request(Method::GET, &path, Value::Null, None);
            return;
        }
        if demo
            && ui.button("Choose MP3").clicked()
            && let Some(file) = pick(true)
        {
            self.page.file = Some(file);
        }
        if let Some(f) = &self.page.file {
            ui.label(f.file_name().unwrap_or_default().to_string_lossy());
        }
        if ui
            .add_enabled(
                self.page.dest != "*"
                    && (!demo
                        || (self.page.file.is_some()
                            && !text(draft, "title").trim().is_empty()
                            && !text(draft, "description").trim().is_empty())),
                action(if demo { "Upload demo" } else { "Save release" }),
            )
            .clicked()
        {
            let mut body = draft.clone();
            let mut path = format!("bands/{}/releases", self.page.dest);
            if demo {
                body["bandId"] = json!(self.page.dest);
                path = "demos".into();
            }
            if editing {
                path.push_str(&format!("/{}", text(&body, "_id")));
                body.as_object_mut().unwrap().retain(|k, _| {
                    matches!(
                        k.as_str(),
                        "title"
                            | "artist"
                            | "releaseDate"
                            | "revision"
                            | "type"
                            | "tracks"
                            | "crop"
                    )
                });
            }

            self.request(
                if editing { Method::PUT } else { Method::POST },
                &path,
                body,
                self.page.file.clone(),
            );
        }
    }
    pub fn details(&mut self, ui: &mut Ui, row: &Row) {
        ui.heading(&row.title);
        ui.label(mono(&row.group));
        if row.kind == "release" {
            if row.source["crop"].is_object() {
                self.picture(ui, &row.cover());
            }
            self.export_button(ui, row, None);
            for (title, id, n) in &row.tracks {
                ui.horizontal_wrapped(|ui| {
                    if ui.button("Play").clicked() {
                        self.queue.clear();
                        self.pending = format!("{title} · Version {n}");
                        self.send(Command::Stream(format!("demos/{id}/versions/{n}/audio")));
                    }
                    ui.label(title);
                    ui.label(mono(format!("Version {n}")));
                });
            }
            if row.source["canEdit"] == true && ui.add(action("Edit release")).clicked() {
                self.page = Page {
                    creating: true,
                    draft: row.source.clone(),
                    dest: row.band.clone(),
                    ..Default::default()
                };
            }
            return;
        }
        let owner = row.info["userId"] == self.uid;
        let base = format!("demos/{}", row.id);
        ui.label(text(&row.info, "description"));
        ui.horizontal_wrapped(|ui| {
            for (i, label) in [
                "Versions",
                "Band comments",
                "Listener feedback",
                "Sharing",
                "Edit demo",
            ]
            .iter()
            .enumerate()
            {
                if owner || i < 3 {
                    ui.selectable_value(&mut self.page.section, i, *label);
                }
            }
        });
        let n = &mut self.page.version;
        if *n == 0 {
            *n = row.tracks[0].2;
        }
        if self.page.section <= 2 {
            let history = format!("{base}/versions");
            let versions = self
                .page
                .data
                .get(&history)
                .unwrap_or(&row.source["versions"]);
            ui.horizontal_wrapped(|ui| {
                for v in items(versions) {
                    if let Some(num) = v["versionNumber"].as_u64()
                        && ui
                            .selectable_value(n, num, format!("Version {num}"))
                            .changed()
                    {
                        self.page.reply.clear();
                        self.page.edit.clear();
                        self.page.form.remove("Comment");
                    }
                }
            });
            let n = *n;
            let path = format!("{base}/versions/{n}");
            if self.page.section == 0 {
                ui.horizontal_wrapped(|ui| {
                    if ui.add(action("Play version")).clicked() {
                        self.queue.clear();
                        self.pending = format!("{} · Version {n}", row.title);
                        self.send(Command::Stream(format!("{path}/audio")));
                    }
                    if ui.button("Download original").clicked()
                        && let Some(to) = rfd::FileDialog::new()
                            .add_filter("MP3", &["mp3"])
                            .set_file_name(format!("demo-v{n}.mp3"))
                            .save_file()
                    {
                        self.send(Command::Download(format!("{path}/download"), to));
                    }
                    self.export_button(ui, row, Some(n));
                    if n != row.tracks[0].2 && self.page.confirm(ui, "Restore version", &path) {
                        self.write(
                            Method::POST,
                            &format!("{path}/restore"),
                            json!({"currentVersionId":row.source["currentVersionId"]}),
                        );
                    }
                });
                if let Some(v) = self.get(ui, &format!("{base}/versions")) {
                    self.compare(ui, row, items(&v));
                    for mix in items(&v) {
                        if mix["versionNumber"] == n {
                            ui.label(text(mix, "changeNote"));
                            crate::community::recording_alternative(ui, mix);
                        }
                    }
                }
            } else {
                let listener = self.page.section == 2;
                self.thread(
                    ui,
                    &format!("{path}/{}comments", if listener { "listener-" } else { "" }),
                    listener,
                );
            }
        } else if owner && self.page.section == 3 {
            self.sharing(
                ui,
                &base,
                items(&self.bands)
                    .iter()
                    .any(|b| b["_id"] == row.band && b["personal"] == true),
            );
        } else if owner {
            let title = self.page.input(ui, "Title", &row.title);
            let description = self
                .page
                .input(ui, "Description", text(&row.info, "description"));
            let key = self.page.input(ui, "Key", text(&row.info, "key"));
            let tempo = self.page.input(
                ui,
                "Tempo (BPM)",
                &row.info["tempo"]
                    .as_f64()
                    .map(|n| n.to_string())
                    .unwrap_or_default(),
            );
            if ui.add(action("Save changes")).clicked() {
                let mut body = json!({"title":title,"description":description,"key":key});
                if !tempo.trim().is_empty() {
                    let Ok(value) = tempo.parse::<f64>() else {
                        self.status = "Enter a numeric tempo.".into();
                        return;
                    };
                    body["tempo"] = json!(value);
                }
                self.write(Method::PATCH, &base, body);
            }
            if self.page.confirm(ui, "Delete demo", &base) {
                self.write(Method::DELETE, &base, Value::Null);
            }
        }
    }
    fn compare(&mut self, ui: &mut Ui, row: &Row, versions: &[Value]) {
        if versions.len() < 2 {
            return;
        }
        if self.page.mixes == [0, 0] {
            let mut newest = versions
                .iter()
                .rev()
                .filter_map(|v| v["versionNumber"].as_u64());
            self.page.mixes = [
                newest.next().unwrap_or_default(),
                newest.next().unwrap_or_default(),
            ];
        }
        ui.label(bold("A/B mix comparison", 18.));
        ui.horizontal_wrapped(|ui| {
            for (i, label) in ["A", "B"].iter().enumerate() {
                egui::ComboBox::from_id_salt(label)
                    .selected_text(format!("Mix {label} · Version {}", self.page.mixes[i]))
                    .show_ui(ui, |ui| {
                        for n in versions
                            .iter()
                            .rev()
                            .filter_map(|v| v["versionNumber"].as_u64())
                        {
                            ui.selectable_value(&mut self.page.mixes[i], n, format!("Version {n}"));
                        }
                    });
                let n = self.page.mixes[i];
                let path = format!("demos/{}/versions/{n}/audio", row.id);
                if ui
                    .add_enabled(
                        self.page.mixes[0] != self.page.mixes[1],
                        Button::new(format!("Switch to {label}")),
                    )
                    .clicked()
                {
                    self.page.version = n;
                    if self.sound.is_some() && self.audio_path == path {
                        continue;
                    }
                    self.queue.clear();
                    self.pending = format!("{} · Version {n}", row.title);
                    self.send(Command::Stream(path));
                    self.comparing = true;
                }
            }
        });
    }
    fn sharing(&mut self, ui: &mut Ui, base: &str, personal: bool) {
        let path = format!("{base}/share");
        let Some(v) = self.get(ui, &path) else { return };
        for (key, suffix, label) in [
            ("path", "", "Approval required"),
            ("listenPath", "/listen", "Listen only"),
        ] {
            if !personal && !suffix.is_empty() {
                continue;
            }
            ui.horizontal_wrapped(|ui| {
                ui.label(bold(label, 18.));
                let url = text(&v, key);
                let api = format!("{path}{suffix}");
                if !url.is_empty() {
                    self.copy(ui, url, "Copy link");
                    if self.page.confirm(ui, "Disable link", &api) {
                        self.write(Method::DELETE, &api, Value::Null);
                    }
                } else if ui.button("Create link").clicked() {
                    self.write(Method::PUT, &api, Value::Null);
                }
            });
            ui.label(if suffix.is_empty() {
                "Workspace members keep access. Disabling this link clears all pending requests and approvals."
            } else {
                "Anyone with this link can hear current and future versions without signing in. No comments or original downloads."
            });
        }
        if v["path"].is_string()
            && let Some(list) = self.get(ui, &format!("{path}/listeners"))
        {
            ui.label("Verify the account ID privately before approving. Names can repeat.");
            for listener in items(&list) {
                ui.horizontal_wrapped(|ui| {
                    ui.label(text(listener, "username"));
                    ui.label(mono(text(listener, "status")));
                    ui.label(mono(text(listener, "id")));
                    let api = format!("{path}/listeners/{}", text(listener, "id"));
                    if listener["status"] == "pending" && ui.add(action("Approve")).clicked() {
                        self.write(Method::PUT, &api, Value::Null);
                    }
                    if self.page.confirm(ui, "Remove", &api) {
                        self.write(Method::DELETE, &api, Value::Null);
                    }
                });
            }
        }
    }
}
