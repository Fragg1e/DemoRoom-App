use super::*;
use egui::{Frame, Stroke, TopBottomPanel};
fn clock(t: f32) -> String {
    let s = t as u32;
    format!("{}:{:02}", s / 60, s % 60)
}
impl App {
    pub fn play_tracks(&mut self, row: &Row) {
        self.queue = row
            .tracks
            .iter()
            .map(|(title, id, n)| {
                (
                    format!("{title}   ·   Version {n}"),
                    format!("demos/{id}/versions/{n}/audio"),
                )
            })
            .collect();
        self.next_track();
    }
    pub fn next_track(&mut self) {
        if let Some((name, path)) = self.queue.pop_front() {
            self.pending = name;
            self.send(Command::Stream(path));
        }
    }
    fn nav(&mut self, ui: &mut Ui) {
        let old = self.tab;
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = 16.;
            ui.image((self.art.mark.id(), vec2(26., 26.)));
            ui.label(bold("DemoRoom", 22.));
            let compact = ui.available_width() < 790.;
            ui.add_space(if compact { 4. } else { 16. });
            let menu = |ui: &mut Ui, app: &mut Self| {
                if !app.user.is_empty() && ui.add(Button::new("Home").frame(false)).clicked() {
                    app.tab = 0;
                    app.band = if app.favourite.is_empty() {
                        personal(&app.bands)
                    } else {
                        app.favourite.clone()
                    };
                    app.query.clear();
                    app.send(Command::Home);
                    app.page = Page::default();
                    ui.close_menu();
                }
                for (i, t) in [
                    "My demos", "Releases", "Sync", "Reviews", "Sets", "Bands", "Account", "Shared",
                ]
                .iter()
                .enumerate()
                {
                    if app.user.is_empty() && !matches!(i, 0 | 2) {
                        continue;
                    }
                    let t = if app.user.is_empty() && i == 0 {
                        "Sign in"
                    } else {
                        t
                    };
                    if compact {
                        if ui.selectable_label(i == app.tab, bold(t, 16.)).clicked() {
                            app.tab = i;
                            if i == 0 {
                                app.band = personal(&app.bands);
                                app.page = Page::default();
                            }
                            ui.close_menu();
                        }
                        continue;
                    }
                    let r = ui.add(
                        Button::new(
                            egui::RichText::new(t)
                                .size(15.)
                                .family(egui::FontFamily::Proportional),
                        )
                        .frame(false)
                        .min_size(vec2(0., 44.)),
                    );
                    if app.tab == i || r.has_focus() || r.hovered() {
                        ui.painter().line_segment(
                            [r.rect.left_bottom(), r.rect.right_bottom()],
                            Stroke::new(3_f32, ORANGE),
                        );
                    }
                    if r.clicked() {
                        app.tab = i;
                        if i == 0 {
                            app.band = personal(&app.bands);
                            app.page = Page::default();
                        }
                    }
                }
            };
            if !compact {
                menu(ui, self);
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.menu_button("Menu", |ui| {
                    if compact {
                        menu(ui, self);
                        ui.separator();
                    }
                    if ui
                        .add(Button::new(if self.dark { "Light" } else { "Dark" }).frame(false))
                        .clicked()
                    {
                        ui.close_menu();
                        self.dark = !self.dark;
                        theme(ui.ctx(), self.dark);
                    }
                    if !self.user.is_empty() && ui.button("Sign out").clicked() {
                        ui.close_menu();
                        self.send(Command::Logout);
                    }
                    if let Ok(origin) = worker::origin(self.page.public_origin.as_deref().unwrap_or(&self.host))
                        && ui.hyperlink_to("Help and reporting", format!("{origin}/support")).clicked()
                    {
                        ui.close_menu();
                    }
                    if ui.add(Button::new("Quit").frame(false)).clicked() {
                        self.quit(ui.ctx());
                    }
                });
            });
        });
        if self.tab != old {
            if self.tab <= 1 && !self.user.is_empty() && !self.busy {
                self.send(Command::Refresh);
            }
            self.page = Page::default();
            self.selected.clear();
            self.note.clear();
        }
    }
    pub fn panels(&mut self, ctx: &egui::Context) {
        if self.sound.as_ref().is_some_and(|(_, s)| s.empty()) && !self.busy {
            self.sound = None;
            self.next_track();
        }
        TopBottomPanel::top("bar")
            .frame(
                Frame::new()
                    .fill(if self.dark { INK } else { WHITE })
                    .inner_margin(egui::Margin::symmetric(0, 9))
                    .stroke(Stroke::new(
                        1_f32,
                        if self.dark {
                            egui::Color32::DARK_GRAY
                        } else {
                            LINE
                        },
                    )),
            )
            .show(ctx, |ui| {
                ui.add_enabled_ui(!self.busy && !self.quitting, |ui| {
                    centered(ui, |ui| self.nav(ui))
                });
            });
        if self.busy || self.quitting || !self.status.is_empty() {
            TopBottomPanel::bottom("status").show(ctx, |ui| {
                centered(ui, |ui| {
                    ui.horizontal_wrapped(|ui| {
                        if self.quitting {
                            ui.label("Finishing pending work…");
                        } else if self.busy {
                            ui.spinner();
                            ui.label("Working…");
                        } else {
                            ui.label(&self.status);
                            if ui.button("Dismiss").clicked() {
                                self.status.clear();
                            }
                        }
                    });
                });
            });
        }
        if let Some((_, sink)) = &self.sound {
            TopBottomPanel::bottom("player")
                .frame(
                    Frame::new()
                        .fill(INK)
                        .inner_margin(egui::Margin::symmetric(0, 12)),
                )
                .show(ctx, |ui| {
                    centered(ui, |ui| {
                        let mut pos = sink.get_pos().as_secs_f32();
                        let compact = ui.available_width() < 620.;
                        let progress = |ui: &mut Ui, pos: &mut f32| {
                            ui.visuals_mut().selection.bg_fill = ORANGE;
                            ui.spacing_mut().slider_width = if compact {
                                ui.available_width() - 2.
                            } else {
                                (ui.available_size_before_wrap().x - 145.).max(85.)
                            };
                            ui.spacing_mut().interact_size.y = 22.;
                            let r = ui.add(
                                egui::Slider::new(pos, 0.0..=self.duration)
                                    .show_value(false)
                                    .trailing_fill(true),
                            );
                            r.widget_info(|| {
                                egui::WidgetInfo::labeled(
                                    egui::WidgetType::Slider,
                                    true,
                                    "Playback position",
                                )
                            });
                            r.changed() && sink.try_seek(Duration::from_secs_f32(*pos)).is_err()
                        };
                        ui.add(egui::Label::new(bold(&self.playing, 18.).color(WHITE)).truncate());
                        if compact && self.duration > 0. && progress(ui, &mut pos) {
                            self.status = "This recording does not support seeking.".into();
                        }
                        ui.horizontal_wrapped(|ui| {
                            if ui
                                .add(action(if sink.is_paused() { "Resume" } else { "Pause" }))
                                .clicked()
                            {
                                if sink.is_paused() {
                                    sink.play()
                                } else {
                                    sink.pause()
                                }
                            }
                            if ui.button("Stop").clicked() {
                                self.queue.clear();
                                sink.stop();
                            }
                            if !compact && self.duration > 0. && progress(ui, &mut pos) {
                                self.status = "This recording does not support seeking.".into();
                            }
                            ui.label(
                                mono(format!("{} / {}", clock(pos), clock(self.duration)))
                                    .color(WHITE),
                            );
                        });
                    })
                });
        }
        egui::CentralPanel::default()
            .frame(Frame::new().fill(ctx.style().visuals.panel_fill))
            .show(ctx, |ui| {
                egui::ScrollArea::vertical()
                    .id_salt(self.tab)
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.add_space(if ui.available_width() > 850. {
                            28.
                        } else {
                            22.
                        });
                        centered(ui, |ui| {
                            ui.add_enabled_ui(!self.busy && !self.quitting, |ui| {
                                match self.tab {
                                    2 => self.sync_panel(ui),
                                    7 if self.page.public_origin.is_some() => self.shared(ui),
                                    _ if self.user.is_empty() => self.login(ui),
                                    0 | 1 => self.library(ui),
                                    3 => self.reviews(ui),
                                    4 => self.sets(ui),
                                    5 => self.bands_page(ui),
                                    7 => self.shared(ui),
                                    _ => self.account(ui),
                                }
                                ui.add_space(24.);
                            })
                            .inner
                        });
                    });
            });
    }
}
