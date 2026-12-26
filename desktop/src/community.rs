use super::*;
use reqwest::Method;
fn thread_audio(path: &str) -> String {
    let base = path.rsplit_once('/').map_or(path, |(base, _)| base);
    if base.starts_with("shared/") {
        base.replace("/versions/", "/audio/")
    } else {
        format!("{base}/audio")
    }
}
fn parts(s: &str) -> Vec<&str> {
    s.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect()
}
fn instruments(v: &Value) -> String {
    items(&v["instruments"])
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(", ")
}
fn token_path(host: &str, input: &str, guest: bool) -> Option<String> {
    let origin = worker::origin(host).ok()?;
    let route = input.trim().strip_prefix(&origin).unwrap_or(input.trim());
    let (prefix, token) = route.strip_prefix('/')?.split_once('/')?;
    if token.len() != 43
        || !token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return None;
    }
    let base = match prefix {
        "listen" => "shared/listen",
        "s" if !guest => "shared",
        "sets" if !guest => "listening-sets/shared",
        "join" if !guest => "bands/invite-links",
        _ => return None,
    };
    Some(format!("{base}/{token}"))
}
impl App {
    fn header(&mut self, ui: &mut Ui, name: &str) {
        self.art.jacket(ui, name, |ui| {
            if ui.add(action("Refresh")).clicked() {
                self.page.data.clear();
                self.page.form.remove("loading");
            }
        });
    }
    pub fn reviews(&mut self, ui: &mut Ui) {
        self.header(ui, "Reviews");
        let Some(v) = self.get(ui, "review") else {
            return;
        };
        if items(&v).is_empty() {
            ui.label("No demos to review.");
        }
        for d in items(&v) {
            let id = text(d, "id");
            ui.horizontal_wrapped(|ui| {
                self.art.sleeve(ui, id, 56.);
                ui.label(bold(text(d, "title"), 23.));
                if d["formerBand"] == true {
                    if self.page.confirm(ui, "Disable former band link", id) {
                        self.write(Method::DELETE, &format!("demos/{id}/share"), Value::Null);
                    }
                    return;
                }
                ui.label(mono(format!("{} pending", d["pending"])));
                let active = d["reviewActive"] == true;
                if ui
                    .button(if active { "End review" } else { "Start review" })
                    .clicked()
                {
                    self.write(
                        Method::PUT,
                        &format!("review/{id}"),
                        json!({"active":!active,"versionId":d["versionId"]}),
                    );
                }
                if ui.button("Listeners").clicked() {
                    self.open_review(id, 3, 0);
                }
                for f in items(&d["feedback"]) {
                    if ui
                        .button(format!(
                            "Version {} · {} comments",
                            f["version"], f["count"]
                        ))
                        .clicked()
                    {
                        self.open_review(id, 2, f["version"].as_u64().unwrap_or_default());
                    }
                }
            });
            ui.separator();
        }
    }
    fn open_review(&mut self, id: &str, section: usize, version: u64) {
        self.tab = 0;
        self.query.clear();
        self.band = "*".into();
        self.selected = id.into();
        self.note.clear();
        self.page = Page {
            section,
            version,
            ..Default::default()
        };
    }
    pub fn sets(&mut self, ui: &mut Ui) {
        self.header(ui, "Listening sets");
        let Some(v) = self.get(ui, "listening-sets") else {
            return;
        };
        if !self.page.creating {
            if ui.add(action("New listening set")).clicked() {
                self.page.creating = true;
                self.page.draft = json!({"title":"","demoIds":[]});
            }
            for set in items(&v["sets"]) {
                ui.horizontal_wrapped(|ui| {
                    ui.label(bold(text(set, "title"), 22.));
                    ui.label(mono(format!("{} tracks", items(&set["demoIds"]).len())));
                    self.copy(ui, text(set, "path"), "Copy link");
                    if ui.button("Play set").clicked() {
                        self.tab = 7;
                        self.page = Page {
                            link: text(set, "path").into(),
                            target: token_path(&self.host, text(set, "path"), false)
                                .unwrap_or_default(),
                            ..Default::default()
                        };
                    }
                    if ui.button("Edit").clicked() {
                        self.page.creating = true;
                        self.page.draft = set.clone();
                    }
                    let id = text(set, "id");
                    if self.page.confirm(ui, "Delete set", id) {
                        self.write(Method::DELETE, &format!("listening-sets/{id}"), Value::Null);
                    }
                });
                ui.separator();
            }
            return;
        }
        let d = &mut self.page.draft;
        let mut title = text(d, "title").to_string();
        field(ui, "Set title", &mut title);
        d["title"] = json!(title);
        let ids = d["demoIds"].as_array_mut().unwrap();
        let choices = items(&v["demos"]);
        let mut remove = None;
        for i in 0..ids.len() {
            ui.horizontal_wrapped(|ui| {
                let name = choices
                    .iter()
                    .find(|c| c["id"] == ids[i])
                    .map_or("Unavailable", |c| text(c, "title"));
                ui.label(format!("{}. {name}", i + 1));
                if i > 0 && ui.button("Move up").clicked() {
                    ids.swap(i - 1, i);
                }
                if ui.button("Remove").clicked() {
                    remove = Some(i);
                }
            });
        }
        if let Some(i) = remove {
            ids.remove(i);
        }
        ui.label("Add demos with approval links");
        ui.horizontal_wrapped(|ui| {
            for c in choices {
                if !ids.contains(&c["id"]) && ui.button(text(c, "title")).clicked() {
                    ids.push(c["id"].clone());
                }
            }
        });
        if ui
            .add_enabled(!ids.is_empty(), action("Save set"))
            .clicked()
        {
            let mut body = json!({"title":title,"demoIds":ids});
            if let Some(id) = d["id"].as_str() {
                body["revision"] = d["revision"].clone();
                let path = format!("listening-sets/{id}");
                self.write(Method::PATCH, &path, body);
            } else {
                self.write(Method::POST, "listening-sets", body);
            }
        }
        if ui.button("Cancel").clicked() {
            self.page.creating = false;
        }
    }
    pub fn account(&mut self, ui: &mut Ui) {
        self.header(ui, "Account");
        ui.heading(&self.user);
        ui.label(mono(&self.uid));
        if ui.button("Copy account ID").clicked() {
            ui.ctx().copy_text(self.uid.clone());
        }
        let Some(v) = self.get(ui, "users/profile") else {
            return;
        };
        if v["hasPhoto"] == true {
            self.picture(ui, "users/profile/photo");
        }
        let bio = self.page.input(ui, "Bio", text(&v, "bio"));
        let inst = self
            .page
            .input(ui, "Instruments (comma separated)", &instruments(&v));
        ui.horizontal_wrapped(|ui| {
            if ui.add(action("Save profile")).clicked() {
                self.write(
                    Method::PUT,
                    "users/profile",
                    json!({"bio":bio,"instruments":parts(&inst)}),
                );
            }
            if ui.button("Upload photo").clicked()
                && let Some(f) = pick(false)
            {
                self.request(Method::PUT, "users/profile/photo", Value::Null, Some(f));
            }
            if v["hasPhoto"] == true && self.page.confirm(ui, "Remove photo", "photo") {
                self.write(Method::DELETE, "users/profile/photo", Value::Null);
            }
        });
        ui.label(format!("{} sync items on this PC", self.jobs.len()));
    }
    pub fn bands_page(&mut self, ui: &mut Ui) {
        self.header(ui, "Bands");
        let Some(invites) = self.get(ui, "bands/invitations") else {
            return;
        };
        let Some(fav) = self.get(ui, "bands/favourite") else {
            return;
        };
        let inst = self
            .page
            .input(ui, "Your instruments (comma separated)", "");
        for b in items(&invites) {
            ui.horizontal_wrapped(|ui| {
                ui.label(text(b, "name"));
                for a in ["Accept", "Decline"] {
                    if ui.button(a).clicked() {
                        self.write(
                            Method::POST,
                            &format!("bands/{}/{}", text(b, "_id"), a.to_lowercase()),
                            json!({"instruments":parts(&inst)}),
                        );
                    }
                }
            });
        }
        let name = self.page.input(ui, "New band name", "");
        if ui.add(action("Create band")).clicked() {
            self.write(
                Method::POST,
                "bands",
                json!({"name":name,"instruments":parts(&inst)}),
            );
        }
        if personal(&self.bands) == "*" && ui.button("Create personal workspace").clicked() {
            self.write(Method::PUT, "bands/personal", json!({}));
        }
        for b in items(&self.bands.clone()) {
            if b["personal"] == true {
                continue;
            }
            ui.separator();
            let id = text(b, "_id");
            let base = format!("bands/{id}");
            ui.horizontal_wrapped(|ui| {
                ui.label(bold(text(b, "name"), 24.));
                if ui.button("Demos").clicked() {
                    self.tab = 0;
                    self.band = id.into();
                    self.send(Command::Refresh);
                    self.query.clear();
                    self.page = Page::default();
                }
                let favorite = fav["favouriteBandId"] == id;
                if ui
                    .button(if favorite {
                        "Remove favourite"
                    } else {
                        "Make favourite"
                    })
                    .clicked()
                {
                    self.write(
                        Method::PUT,
                        "bands/favourite",
                        json!({"favouriteBandId":if favorite{None}else{Some(id)}}),
                    );
                }
                if ui.button("Lineup").clicked() {
                    self.page.target = id.into();
                    self.page.form.clear();
                    self.page.draft = Value::Null;
                    self.page.receipt = Value::Null;
                }
            });
            if self.page.target != id {
                continue;
            }
            let Some(roster) = self.get(ui, &format!("{base}/members")) else {
                return;
            };
            let owner = roster["ownerId"] == self.uid;
            for group in ["members", "invitations"] {
                for m in items(&roster[group]) {
                    let account = text(m, "_id");
                    ui.horizontal_wrapped(|ui| {
                        ui.label(bold(text(m, "username"), 17.));
                        ui.label(if group == "members" {
                            instruments(m)
                        } else {
                            "Invited".into()
                        });
                        if group == "members" && ui.button("Profile").clicked() {
                            self.page.link = account.into();
                        }
                        if owner && account != self.uid && self.page.confirm(ui, "Remove", account)
                        {
                            self.write(
                                Method::DELETE,
                                &format!("{base}/{group}/{account}"),
                                Value::Null,
                            );
                        }
                    });
                    if self.page.link == account
                        && let Some(p) = self.get(ui, &format!("{base}/members/{account}"))
                    {
                        ui.label(text(&p, "bio"));
                        ui.label(mono(instruments(&p)));
                        for band in items(&p["bands"]) {
                            ui.label(format!("{} · {}", text(band, "name"), instruments(band)));
                        }
                    }
                }
            }
            if self.page.draft.is_null() {
                self.page.draft = roster["mine"].clone();
            }
            let inst = self
                .page
                .input(ui, "Band instruments", &instruments(&roster["mine"]));
            for (k, t) in [
                ("shareMembership", "Show membership"),
                ("shareProfile", "Share profile"),
            ] {
                let mut value = self.page.draft[k] == true;
                ui.checkbox(&mut value, t);
                self.page.draft[k] = json!(value);
            }
            if ui.button("Save membership").clicked() {
                self.page.draft["instruments"] = json!(parts(&inst));
                self.write(
                    Method::PUT,
                    &format!("{base}/membership"),
                    self.page.draft.clone(),
                );
            }
            if owner {
                let name = self.page.input(ui, "Band name", text(b, "name"));
                if ui.button("Rename").clicked() {
                    self.write(Method::PATCH, &base, json!({"name":name}));
                }
                let account = self.page.input(ui, "Invite by account ID", "");
                ui.horizontal_wrapped(|ui| {
                    if ui.button("Invite").clicked() {
                        self.write(
                            Method::POST,
                            &format!("{base}/invitations"),
                            json!({"accountId":account}),
                        );
                    }
                    if ui.button("Create invite link").clicked() {
                        self.write(Method::POST, &format!("{base}/invite-link"), json!({}));
                    }
                    self.copy(ui, text(&self.page.receipt, "path"), "Copy invite");
                    if self.page.confirm(ui, "Revoke invite link", id) {
                        self.write(Method::DELETE, &format!("{base}/invite-link"), Value::Null);
                    }
                    if self.page.confirm(ui, "Delete band", id) {
                        self.write(Method::DELETE, &base, Value::Null);
                    }
                });
            } else if self.page.confirm(ui, "Leave band", id) {
                self.write(Method::POST, &format!("{base}/leave"), json!({}));
            }
        }
    }
}
impl App {
    pub fn links(&mut self, ui: &mut Ui) {
        let guest = self.user.is_empty();
        self.header(ui, if guest { "Listen only" } else { "Open link" });
        if guest {
            field(ui, "DemoRoom server", &mut self.host);
        }
        field(
            ui,
            if guest {
                "Listen-only link"
            } else {
                "Demo, set or band invitation link"
            },
            &mut self.page.link,
        );
        let target = token_path(&self.host, &self.page.link, guest);
        if ui.add(action("Open link")).clicked() {
            self.queue.clear();
            self.sound = None;
            self.page = Page {
                link: self.page.link.clone(),
                origin: self.host.clone(),
                target: target.clone().unwrap_or_default(),
                ..Default::default()
            };
            if target.is_none() {
                self.status =
                    "Enter a valid link for this server. Sign in for private links.".into();
            }
        }
        if guest && self.page.origin != self.host {
            return;
        }
        let Some(path) = target.filter(|p| p == &self.page.target) else {
            return;
        };
        let Some(v) = self.get(ui, &path) else { return };
        if path.starts_with("bands/") {
            ui.heading(text(&v, "name"));
            let inst = self
                .page
                .input(ui, "Your instruments (comma separated)", "");
            if ui.button("Join band").clicked() {
                self.write(Method::POST, &path, json!({"instruments":parts(&inst)}));
            }
        } else if path.starts_with("listening-sets/") {
            ui.heading(text(&v, "title"));
            let tracks = items(&v["tracks"]);
            let track = |v: &Value| {
                (
                    format!("{} · Version {}", text(v, "title"), v["versionNumber"]),
                    format!(
                        "{path}/tracks/{}/audio/{}",
                        text(v, "id"),
                        v["versionNumber"]
                    ),
                )
            };
            if ui.add(action("Play all")).clicked() {
                self.queue = tracks.iter().map(track).collect();
                self.next_track();
            }
            for t in tracks {
                ui.horizontal_wrapped(|ui| {
                    self.art.sleeve(ui, text(t, "id"), 54.);
                    let (name, api) = track(t);
                    if ui.button("Play").clicked() {
                        self.queue.clear();
                        self.pending = name.clone();
                        self.send(Command::Stream(api));
                    }
                    ui.label(bold(name, 20.));
                });
                ui.separator();
            }
        } else if v["denied"] == true {
            ui.label("Confirm your account ID privately with the creator.");
            ui.label(mono(&self.uid));
            if v["pending"] == true {
                ui.label("Approval pending. Refresh to check access.");
            } else if ui.button("Request access").clicked() {
                self.write(Method::POST, &format!("{path}/request"), Value::Null);
            }
        } else {
            let n = v["versionNumber"].as_u64().unwrap_or_default();
            let title = text(&v, "title");
            ui.heading(title);
            ui.label(mono(format!("Version {n}")));
            let newer = self.sound.is_some()
                && metadata_path(&self.audio_path) == Some(&path)
                && self.audio_path != format!("{path}/audio/{n}");
            if newer {
                ui.label(format!(
                    "Version {n} is ready. Switch recordings to see its comments."
                ));
            }
            if ui
                .add(action(if newer { "Play new version" } else { "Play" }))
                .clicked()
            {
                self.pending = format!("{title} · Version {n}");
                self.queue.clear();
                let api = format!("{path}/audio/{n}");
                self.send(if guest {
                    Command::Guest(self.host.clone(), api, true)
                } else {
                    Command::Stream(api)
                });
            }
            if newer || path.starts_with("shared/listen/") {
                return;
            }
            let reactions = format!("{path}/reaction");
            if let Some(r) = self.get(ui, &reactions) {
                ui.horizontal_wrapped(|ui| {
                    for (kind, label) in [
                        ("like", "Like"),
                        ("fire", "Fire"),
                        ("applause", "Applause"),
                        ("mindBlown", "Mind blown"),
                    ] {
                        let mine = r["mine"] == kind;
                        if ui
                            .selectable_label(
                                mine,
                                format!(
                                    "{label}  {}",
                                    r["counts"][kind].as_u64().unwrap_or_default()
                                ),
                            )
                            .clicked()
                        {
                            self.write(
                                if mine { Method::DELETE } else { Method::PUT },
                                &reactions,
                                if mine {
                                    Value::Null
                                } else {
                                    json!({"kind":kind})
                                },
                            );
                        }
                    }
                });
                self.thread(ui, &format!("{path}/versions/{n}/comments"), false);
            }
        }
    }
    pub fn thread(&mut self, ui: &mut Ui, path: &str, readonly: bool) {
        if self.page.thread != path {
            if path.starts_with("shared/")
                && self.page.edit.is_empty()
                && let Some(draft) = self
                    .page
                    .form
                    .remove("Comment")
                    .filter(|s| !s.trim().is_empty())
            {
                self.page.earlier_draft = Some(draft);
            }
            self.page.thread = path.into();
            self.page.reply.clear();
            self.page.edit.clear();
            self.page.inspect.clear();
            self.page.attach = false;
            self.page.form.remove("Comment");
        }
        let audio = thread_audio(path);
        let playing = self.sound.is_some() && self.audio_path == audio;
        let Some(comments) = self.get(ui, path) else {
            return;
        };
        if items(&comments).is_empty() {
            ui.label("No comments yet.");
        }
        for c in items(&comments) {
            let id = if c["id"].is_string() {
                text(c, "id")
            } else {
                text(c, "_id")
            };
            let api = format!("{path}/{id}");
            ui.push_id(id, |ui| {
                ui.separator();
                if c["deleted"] == true {
                    ui.weak("Comment removed");
                    return;
                }
                if let Some(parent) = c["parentId"].as_str()
                    && let Some(p) = items(&comments)
                        .iter()
                        .find(|p| p["id"] == parent || p["_id"] == parent)
                {
                    ui.weak(format!("Reply to {}", text(&p["author"], "username")));
                }
                ui.horizontal_wrapped(|ui| {
                    let author = text(&c["author"], "id");
                    if author.is_empty() {
                        ui.label("Unavailable author");
                    } else if ui
                        .add(Button::new(bold(text(&c["author"], "username"), 17.)).frame(false))
                        .clicked()
                    {
                        self.page.inspect = format!("{path}/authors/{author}");
                    }
                    if let Some(time) = c["atSeconds"].as_u64()
                        && ui
                            .button(mono(format!("{}:{:02}", time / 60, time % 60)))
                            .clicked()
                    {
                        if playing && let Some((_, sink)) = &self.sound {
                            let _ = sink.try_seek(Duration::from_secs(time));
                        } else {
                            self.queue.clear();
                            let title = if path.starts_with("demos/") {
                                self.rows
                                    .iter()
                                    .find(|r| r.id == self.selected)
                                    .map(|r| r.title.as_str())
                                    .unwrap_or("Demo")
                            } else {
                                self.page
                                    .data
                                    .get(&self.page.target)
                                    .map(|v| text(v, "title"))
                                    .unwrap_or("Shared demo")
                            };
                            self.pending = format!(
                                "{title} · Version {}",
                                path.split("/versions/")
                                    .nth(1)
                                    .and_then(|s| s.split('/').next())
                                    .unwrap_or_default()
                            );
                            self.send(Command::Stream(audio.clone()));
                            self.seek = Some(time);
                        }
                    }
                    ui.label(text(c, "text"));
                });
                ui.horizontal_wrapped(|ui| {
                    for r in items(&c["reactions"]) {
                        if ui
                            .add_enabled(
                                !readonly,
                                Button::new(format!("{} {}", text(r, "emoji"), r["count"])),
                            )
                            .clicked()
                        {
                            self.write(
                                if r["mine"] == true {
                                    Method::DELETE
                                } else {
                                    Method::PUT
                                },
                                &format!("{api}/reactions"),
                                json!({"emoji":r["emoji"]}),
                            );
                        }
                    }
                    if !items(&c["reactions"]).is_empty() && ui.button("Reactions").clicked() {
                        self.page.inspect = format!("{api}/reactions");
                    }
                    if readonly {
                        return;
                    }
                    if ui.button("Reply").clicked() {
                        self.page.reply = id.into();
                        self.page.edit.clear();
                    }
                    ui.menu_button("React", |ui| {
                        for e in ["❤️", "🔥", "👏", "👍"] {
                            if ui.button(e).clicked() {
                                let mine = items(&c["reactions"])
                                    .iter()
                                    .any(|r| r["emoji"] == e && r["mine"] == true);
                                self.write(
                                    if mine { Method::DELETE } else { Method::PUT },
                                    &format!("{api}/reactions"),
                                    json!({"emoji":e}),
                                );
                                ui.close_menu();
                            }
                        }
                    });
                    if c["author"]["id"] == self.uid {
                        if ui.button("Edit").clicked() {
                            self.page.edit = id.into();
                            self.page.reply.clear();
                            self.page
                                .form
                                .insert("Comment".into(), text(c, "text").into());
                        }
                        if self.page.confirm(ui, "Delete comment", id) {
                            self.write(Method::DELETE, &api, Value::Null);
                        }
                    }
                });
            });
        }
        if !self.page.inspect.is_empty() {
            let inspect = self.page.inspect.clone();
            if ui.button("Close details").clicked() {
                self.page.inspect.clear();
            } else if let Some(info) = self.get(ui, &inspect) {
                if inspect.ends_with("/reactions") {
                    for r in items(&info) {
                        ui.label(format!(
                            "{}  {}",
                            text(&r["author"], "username"),
                            items(&r["emojis"])
                                .iter()
                                .filter_map(Value::as_str)
                                .collect::<String>()
                        ));
                    }
                } else {
                    ui.heading(text(&info, "username"));
                    if info["hasPhoto"] == true {
                        self.picture(ui, &format!("{inspect}/photo"));
                    }
                    ui.label(text(&info, "bio"));
                    ui.label(mono(instruments(&info)));
                    for band in items(&info["bands"]) {
                        ui.label(format!("{} · {}", text(band, "name"), instruments(band)));
                    }
                }
            }
        }
        if readonly {
            return;
        }
        if (!self.page.reply.is_empty() || !self.page.edit.is_empty())
            && ui.button("Cancel reply or edit").clicked()
        {
            self.page.reply.clear();
            self.page.edit.clear();
            self.page.form.remove("Comment");
        }
        if path.starts_with("shared/") {
            ui.weak(
                "Everyone with approved access can see your username, profile picture and comment.",
            );
            if self.page.earlier_draft.is_some() {
                ui.label("Your draft is from an earlier mix.");
                if ui.button("Reuse draft").clicked()
                    && let Some(draft) = self.page.earlier_draft.take()
                {
                    self.page.form.insert("Comment".into(), draft);
                }
                if ui.button("Discard draft").clicked() {
                    self.page.earlier_draft = None;
                }
                return;
            }
        }
        let comment = self.page.input(ui, "Comment", "");
        let editing = !self.page.edit.is_empty();
        if playing && !editing {
            ui.checkbox(&mut self.page.attach, "Attach current time");
        }
        if ui
            .add_enabled(
                !comment.trim().is_empty(),
                action(if editing {
                    "Save comment"
                } else {
                    "Post comment"
                }),
            )
            .clicked()
        {
            let mut body = json!({"text":comment});
            if editing {
                self.write(Method::PATCH, &format!("{path}/{}", self.page.edit), body);
            } else {
                if !self.page.reply.is_empty() {
                    body["parentId"] = json!(self.page.reply);
                }
                if playing
                    && self.page.attach
                    && let Some((_, sink)) = &self.sound
                {
                    body["atSeconds"] = json!(sink.get_pos().as_secs());
                }
                self.write(Method::POST, path, body);
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn comments_use_only_the_corresponding_recording() {
        assert_eq!(
            thread_audio("shared/token/versions/3/comments"),
            "shared/token/audio/3"
        );
        assert_eq!(
            thread_audio("demos/id/versions/2/listener-comments"),
            "demos/id/versions/2/audio"
        );
        assert_eq!(
            metadata_path("listening-sets/shared/token/tracks/id/audio/4"),
            Some("listening-sets/shared/token/tracks/id")
        );
    }
    #[test]
    fn links_are_bound_to_origin_and_access_mode() {
        let token = "A".repeat(43);
        let host = "https://room.test";
        assert_eq!(
            token_path(host, &format!("{host}/listen/{token}"), true),
            Some(format!("shared/listen/{token}"))
        );
        for path in [
            format!("https://other.test/listen/{token}"),
            format!("/s/{token}"),
            format!("/listen/{token}?next"),
            format!("/join/{token}"),
        ] {
            assert!(token_path(host, &path, true).is_none());
        }
        assert!(token_path(host, &format!("/sets/{token}"), false).is_some());
    }
}
