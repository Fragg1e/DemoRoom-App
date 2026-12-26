use super::*;
use anyhow::{Result, ensure};
use egui::{Rect, TextureHandle, Vec2, pos2};

pub fn texture(ctx: &egui::Context, bytes: &[u8]) -> Result<TextureHandle> {
    ensure!(
        bytes.len() <= 8 * 1024 * 1024,
        "Choose an image under 8 MiB."
    );
    let reader = || image::ImageReader::new(Cursor::new(bytes)).with_guessed_format();
    let (w, h) = reader()?.into_dimensions()?;
    ensure!(
        w.max(h) <= 6000 && w * h <= 16_000_000,
        "Choose an image of at most 16 megapixels."
    );
    let mut decoder = reader()?.into_decoder()?;
    use image::ImageDecoder;
    let orientation = decoder.orientation()?;
    let mut image = image::DynamicImage::from_decoder(decoder)?;
    image.apply_orientation(orientation);
    let thumb = image.thumbnail(1200, 1200).into_rgba8();
    Ok(ctx.load_texture(
        "artwork",
        egui::ColorImage::from_rgba_unmultiplied(
            [thumb.width() as usize, thumb.height() as usize],
            &thumb,
        ),
        Default::default(),
    ))
}
impl App {
    pub fn picture(&mut self, ui: &mut Ui, path: &str) {
        if let Some(pic) = self.page.pictures.get(path) {
            ui.image((pic.id(), Vec2::splat(132.)));
        } else if !self.busy && self.page.requested.insert(path.to_owned()) {
            self.send(Command::Picture(path.into()));
        }
    }
    pub fn artwork(&mut self, ui: &mut Ui) {
        if ui.button("Choose artwork").clicked()
            && let Some(file) = pick(false)
        {
            let result = (|| -> Result<_> {
                ensure!(
                    file.metadata()?.len() <= 8 * 1024 * 1024,
                    "Choose an image under 8 MiB."
                );
                texture(ui.ctx(), &std::fs::read(&file)?)
            })();
            match result {
                Ok(pic) => {
                    self.page.file = Some(file);
                    self.page.pictures.insert("local".into(), pic);
                    self.page.draft["crop"] = json!({"x":0.5,"y":0.5,"zoom":1});
                }
                Err(e) => self.status = e.to_string(),
            }
        }
        let d = &mut self.page.draft;
        if !d["crop"].is_object() {
            return;
        }
        let path = if self.page.file.is_some() {
            "local".into()
        } else {
            format!(
                "bands/{}/releases/{}/cover/source?revision={}",
                self.page.dest,
                text(d, "_id"),
                d["revision"]
            )
        };
        if !self.page.pictures.contains_key(&path) {
            self.picture(ui, &path);
            return;
        }
        let pic = &self.page.pictures[&path];
        let mut sliders = [0_f32; 3];
        for (i, (k, label, range)) in [
            ("x", "Horizontal", 0.0..=1.0),
            ("y", "Vertical", 0.0..=1.0),
            ("zoom", "Zoom", 1.0..=3.0),
        ]
        .into_iter()
        .enumerate()
        {
            let mut value = d["crop"][k].as_f64().unwrap_or_default() as f32;
            if ui
                .add(egui::Slider::new(&mut value, range).text(label))
                .changed()
            {
                d["crop"][k] = json!(value);
            }
            sliders[i] = value;
        }
        let [x, y, z] = sliders;
        let vec2_size = pic.size_vec2();
        let (w, h) = (vec2_size.x, vec2_size.y);
        let size = w.min(h) / z;
        let uv = Rect::from_min_size(
            pos2(x * (w - size) / w, y * (h - size) / h),
            vec2(size / w, size / h),
        );
        ui.add(egui::Image::new((pic.id(), Vec2::splat(190.))).uv(uv));
        if ui.button("Remove artwork").clicked() {
            self.page.draft["crop"] = Value::Null;
            self.page.file = None;
        }
    }
    pub fn export_button(&mut self, ui: &mut Ui, row: &Row, n: Option<u64>) {
        let ext = if row.archive() { "zip" } else { "mp3" };
        if ui.button("Export to Music").clicked()
            && let Some(to) = rfd::FileDialog::new()
                .add_filter("Music", &[ext])
                .set_file_name(format!(
                    "{}.{}",
                    sync::folder(&row.title, &row.id[..6]),
                    ext
                ))
                .save_file()
        {
            let mut row = row.clone();
            if let Some(n) = n {
                row.tracks[0].2 = n;
            }
            self.send(Command::Export(row, to));
        }
    }
}
