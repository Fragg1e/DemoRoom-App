use anyhow::{Result, bail, ensure};
use id3::{
    Tag, TagLike, Version,
    frame::{Picture, PictureType},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Serialize, Deserialize, Clone)]
pub struct Job {
    pub origin: String,
    pub user: String,
    pub id: String,
    pub kind: String,
    pub title: String,
    pub token: String,
    pub latest: bool,
    pub folder: String,
}

pub fn validate_id(id: &str) -> Result<()> {
    ensure!(
        id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid item ID"
    );
    Ok(())
}

pub fn folder(title: &str, id: &str) -> String {
    let name: String = title
        .chars()
        .take(40)
        .map(|c| {
            if c.is_alphanumeric() || " -_".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("{} - {}", name.trim(), id)
}

#[derive(Serialize, Deserialize, PartialEq, Debug, Clone)]
struct Stamp(u64, SystemTime);
fn stamp(path: &Path) -> Result<Option<Stamp>> {
    match path.symlink_metadata() {
        Ok(m) => {
            ensure!(m.is_file(), "Unexpected local file");
            Ok(Some(Stamp(m.len(), m.modified()?)))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

#[derive(Serialize, Deserialize, Default)]
struct State {
    manifest: Value,
    stamps: Vec<Stamp>,
}

struct Stage(PathBuf);
impl Stage {
    fn create(dir: &Path) -> Result<Self> {
        let root = dir.join(".demoroom-stage");
        fs::create_dir(&root)?;
        durable(&root.join("owner"), b"DemoRoom sync v1")?;
        Ok(Self(root))
    }
}
impl Drop for Stage {
    fn drop(&mut self) {
        // A pending transaction owns all its files until recovery completes.
        if !matches!(self.0.join("pending.json").try_exists(), Ok(false)) {
            return;
        }
        if let Ok(files) = fs::read_dir(&self.0) {
            for file in files.flatten() {
                let path = file.path();
                if path.extension().is_some_and(|ext| ext == "tmp")
                    && path.file_stem().and_then(|s| s.to_str()).is_some_and(|s| {
                        matches!(s, "state" | "pending")
                            || s.parse::<usize>().is_ok_and(|i| i < 100)
                    })
                    && fs::remove_file(path).is_err()
                {
                    return;
                }
            }
        }
        let _ = fs::remove_file(self.0.join("owner"));
        let _ = fs::remove_dir(&self.0);
    }
}

#[derive(Serialize, Deserialize)]
struct Pending {
    changes: Vec<(usize, Option<Stamp>)>,
    replacements: Vec<Stamp>,
}

fn durable(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut file = fs::File::create_new(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

// Publishing state.tmp is the commit point. Before that, restore the previous
// album. Afterwards, only discard backups. Both paths tolerate another restart.
fn recover(dir: &Path) -> Result<()> {
    let root = dir.join(".demoroom-stage");
    if !root.try_exists()? {
        return Ok(());
    }
    ensure!(root.symlink_metadata()?.is_dir(), "Unexpected staging path");
    if fs::read_dir(&root)?.next().is_none() {
        fs::remove_dir(root)?;
        return Ok(());
    }
    ensure!(
        fs::read(root.join("owner"))? == b"DemoRoom sync v1",
        "Unrecognized staging folder"
    );
    let stage = Stage(root);
    let journal = stage.0.join("pending.json");
    if !journal.try_exists()? {
        return Ok(());
    }
    let pending: Pending = serde_json::from_slice(&fs::read(&journal)?)?;
    let rollback = stage.0.join("state.tmp").try_exists()?;
    if !rollback {
        let state: State = serde_json::from_slice(&fs::read(dir.join(".demoroom.json"))?)?;
        ensure!(
            state.stamps == pending.replacements,
            "Cannot verify committed album"
        );
    }
    for (i, before) in pending.changes.into_iter().rev() {
        ensure!(i < 100, "Invalid recovery slot");
        let backup = stage.0.join(format!("{i}.bak"));
        let dest = dir.join(format!("{:02}.mp3", i + 1));
        if let Some(saved) = stamp(&backup)? {
            ensure!(Some(saved) == before, "Backup changed during recovery");
            if !rollback {
                fs::remove_file(backup)?;
                continue;
            }
        } else if before.is_some()
            || !rollback
            || i >= pending.replacements.len()
            || stage.0.join(format!("{i}.tmp")).try_exists()?
        {
            continue;
        }
        let current = stamp(&dest)?;
        ensure!(
            current.is_none() || current.as_ref() == pending.replacements.get(i),
            "Local edit during recovery. Move the edited MP3 out of the sync folder."
        );
        if before.is_some() {
            fs::rename(backup, dest)?;
        } else if current.is_some() {
            fs::remove_file(dest)?;
        }
    }
    fs::remove_file(journal)?;
    Ok(())
}

pub fn music_tag(m: &Value, title: &str, i: usize, count: usize, cover: Option<&[u8]>) -> Tag {
    let mut tag = Tag::new();
    tag.set_title(title);
    tag.set_album(m["title"].as_str().unwrap_or_default());
    if let Some(artist) = m["artist"].as_str().filter(|v| !v.is_empty()) {
        tag.set_artist(artist);
        tag.set_album_artist(artist);
    }
    if let Some(year) = m["year"].as_i64() {
        tag.set_year(year as i32);
    }
    tag.set_track(i as u32 + 1);
    tag.set_total_tracks(count as u32);
    if let Some(data) = cover {
        tag.add_frame(Picture {
            mime_type: "image/jpeg".into(),
            picture_type: PictureType::CoverFront,
            description: String::new(),
            data: data.to_vec(),
        });
    }
    tag
}
pub fn update(dir: &Path, job: &Job, mut get: impl FnMut(&str) -> Result<Vec<u8>>) -> Result<()> {
    fs::create_dir_all(dir)?;
    ensure!(dir.symlink_metadata()?.is_dir(), "Unexpected folder");
    recover(dir)?;
    let raw = get("manifest")?;
    let m: Value = serde_json::from_slice(&raw)?;
    ensure!(
        m["target"] == job.id && m["kind"] == job.kind && m["latest"] == job.latest,
        "Wrong sync item"
    );
    let tracks = m["tracks"]
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("Missing tracks"))?;
    ensure!((1..=100).contains(&tracks.len()), "Incomplete release");
    let state_path = dir.join(".demoroom.json");
    let prev: State = if stamp(&state_path)?.is_some() {
        serde_json::from_slice(&fs::read(&state_path)?)?
    } else {
        State::default()
    };
    let path = |i: usize| dir.join(format!("{:02}.mp3", i + 1));
    let mut changes = Vec::new();
    let metadata_changed = tracks.len() != prev.stamps.len()
        || ["title", "artist", "year", "cover"]
            .iter()
            .any(|key| m[*key] != prev.manifest[*key])
        || (m["cover"] == true && m["revision"] != prev.manifest["revision"]);
    for i in 0..tracks.len().max(prev.stamps.len()) {
        let current = stamp(&path(i))?;
        if current.is_some() && current.as_ref() != prev.stamps.get(i) {
            bail!("Local edit detected. Move the edited MP3 out of the sync folder.");
        }
        if current.is_none() || metadata_changed || m["tracks"][i] != prev.manifest["tracks"][i] {
            changes.push((i, current));
        }
    }
    if changes.is_empty() {
        return Ok(());
    }
    let stage = Stage::create(dir)?;
    let cover = if m["cover"] == true {
        Some(get(&format!(
            "cover?revision={}",
            m["revision"].as_u64().unwrap_or_default()
        ))?)
    } else {
        None
    };
    let temp = |i: usize| stage.0.join(format!("{i}.tmp"));
    for (i, _) in &changes {
        let Some(track) = tracks.get(*i) else {
            continue;
        };
        let id = track["id"].as_str().unwrap_or_default();
        validate_id(id)?;
        let audio = get(&format!("audio/{id}"))?;
        ensure!(!audio.is_empty(), "Missing audio");
        fs::write(temp(*i), audio)?;
        let tag = music_tag(
            &m,
            track["title"].as_str().unwrap_or_default(),
            *i,
            tracks.len(),
            cover.as_deref(),
        );
        tag.write_to_path(temp(*i), Version::Id3v23)?;
        fs::OpenOptions::new()
            .write(true)
            .open(temp(*i))?
            .sync_all()?;
    }
    ensure!(
        serde_json::from_slice::<Value>(&get("manifest")?)? == m,
        "Mix changed during download. Retrying."
    );
    // Record only bytes we staged or previously managed. Never adopt an unrelated
    // local edit made while another track was downloading.
    let mut stamps = Vec::with_capacity(tracks.len());
    for i in 0..tracks.len() {
        let expected = match stamp(&temp(i))? {
            Some(staged) => staged,
            None => {
                let old = prev
                    .stamps
                    .get(i)
                    .ok_or_else(|| anyhow::anyhow!("File missing"))?;
                ensure!(
                    stamp(&path(i))?.as_ref() == Some(old),
                    "File changed during download"
                );
                old.clone()
            }
        };
        stamps.push(expected);
    }
    let state = stage.0.join("state.tmp");
    durable(
        &state,
        &serde_json::to_vec(&State {
            manifest: m.clone(),
            stamps: stamps.clone(),
        })?,
    )?;
    let pending = Pending {
        changes,
        replacements: stamps,
    };
    let record = stage.0.join("pending.tmp");
    durable(&record, &serde_json::to_vec(&pending)?)?;
    fs::rename(record, stage.0.join("pending.json"))?;
    let result = (|| -> Result<()> {
        for (i, before) in pending.changes {
            let dest = path(i);
            ensure!(stamp(&dest)? == before, "File changed during download");
            let backup = stage.0.join(format!("{i}.bak"));
            if before.is_some() {
                fs::rename(&dest, &backup)?;
            }
            if i < tracks.len() {
                fs::rename(temp(i), dest)?;
            }
        }
        fs::rename(state, state_path)?;
        Ok(())
    })();
    recover(dir)?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn fixture() -> (tempfile::TempDir, Job, Value) {
        let dir = tempfile::tempdir().unwrap();
        let job = Job {
            origin: String::new(),
            user: String::new(),
            token: String::new(),
            kind: "release".into(),
            id: "a".repeat(24),
            title: "Test".into(),
            latest: true,
            folder: String::new(),
        };
        let m = json!({"target":job.id,"kind":"release","latest":true,"title":"Night","artist":"Duo","year":2026,"revision":0,"cover":true,
    "tracks":[{"title":"Intro","id":"b".repeat(24)},{"title":"Outro","id":"c".repeat(24)}]});
        (dir, job, m)
    }
    fn request(path: &str, m: &Value) -> Result<Vec<u8>> {
        if path == "manifest" {
            return Ok(serde_json::to_vec(m)?);
        }
        if path.starts_with("cover?") {
            return Ok(vec![255, 216, 255, 217]);
        }
        Ok([vec![255, 251, 144, 100], vec![0; 960]].concat())
    }
    #[test]
    fn recovery_preserves_local_edits_and_retries_after_they_are_moved() -> Result<()> {
        let (dir, _, _) = fixture();
        let root = dir.path();
        let stage = Stage::create(root)?;
        let backup = stage.0.join("0.bak");
        let dest = root.join("01.mp3");
        fs::write(&backup, b"old")?;
        fs::write(&dest, b"replacement")?;
        let pending = Pending {
            changes: vec![(0, stamp(&backup)?)],
            replacements: vec![stamp(&dest)?.unwrap()],
        };
        fs::write(stage.0.join("state.tmp"), b"pending")?;
        fs::write(stage.0.join("pending.json"), serde_json::to_vec(&pending)?)?;
        drop(stage);
        fs::write(&dest, b"external edit")?;
        assert!(recover(root).is_err());
        assert_eq!(fs::read(&dest)?, b"external edit");
        assert_eq!(fs::read(backup)?, b"old");
        fs::rename(&dest, root.join("personal.mp3"))?;
        recover(root)?;
        assert_eq!(fs::read(dest)?, b"old");
        Ok(())
    }

    #[test]
    fn restart_recovers_partial_replacement_removal_and_addition_before_network() -> Result<()> {
        for committed in [false, true] {
            let (dir, job, _) = fixture();
            let root = dir.path();
            let stage = root.join(".demoroom-stage");
            fs::create_dir(&stage)?;
            fs::write(stage.join("owner"), b"DemoRoom sync v1")?;
            let old = stage.join("0.bak");
            let removed = stage.join("2.bak");
            fs::write(&old, b"original")?;
            fs::write(&removed, b"retired")?;
            let first = root.join("01.mp3");
            let second = root.join("02.mp3");
            fs::write(&first, b"replacement")?;
            fs::write(&second, b"new")?;
            let pending = Pending {
                changes: vec![(0, stamp(&old)?), (1, None), (2, stamp(&removed)?)],
                replacements: vec![stamp(&first)?.unwrap(), stamp(&second)?.unwrap()],
            };
            fs::write(stage.join("pending.json"), serde_json::to_vec(&pending)?)?;
            let state = State {
                manifest: Value::Null,
                stamps: pending.replacements,
            };
            let path = if committed {
                root.join(".demoroom.json")
            } else {
                stage.join("state.tmp")
            };
            fs::write(path, serde_json::to_vec(&state)?)?;
            assert!(update(root, &job, |_| bail!("offline")).is_err());
            recover(root)?;
            assert!(!stage.exists());
            assert_eq!(second.exists(), committed);
            assert_eq!(root.join("03.mp3").exists(), !committed);
            assert_eq!(
                fs::read(first)?,
                if committed {
                    &b"replacement"[..]
                } else {
                    &b"original"[..]
                }
            );
        }
        Ok(())
    }

    #[test]
    fn stable_slots_and_metadata() -> Result<()> {
        let (dir, job, mut m) = fixture();
        update(dir.path(), &job, |p| request(p, &m))?;
        let path = dir.path().join("01.mp3");
        let tag = Tag::read_from_path(&path)?;
        assert_eq!(tag.title(), Some("Intro"));
        assert_eq!(tag.track(), Some(1));
        assert_eq!(tag.total_tracks(), Some(2));
        assert_eq!(tag.album_artist(), Some("Duo"));
        assert_eq!(tag.pictures().count(), 1);
        update(dir.path(), &job, |p| {
            assert_eq!(p, "manifest");
            request(p, &m)
        })?;
        m["tracks"][1]["id"] = json!("d".repeat(24));
        let mut downloaded = vec![];
        update(dir.path(), &job, |p| {
            if p.starts_with("audio/") {
                downloaded.push(p.to_owned());
            }
            request(p, &m)
        })?;
        assert_eq!(downloaded, vec![format!("audio/{}", "d".repeat(24))]);
        m["tracks"].as_array_mut().unwrap().remove(0);
        update(dir.path(), &job, |p| request(p, &m))?;
        assert_eq!(Tag::read_from_path(path)?.title(), Some("Outro"));
        assert!(!dir.path().join("02.mp3").exists());
        Ok(())
    }
    #[test]
    fn concurrent_edit_of_an_unchanged_track_is_never_adopted() -> Result<()> {
        let (dir, job, mut m) = fixture();
        m["cover"] = json!(false);
        update(dir.path(), &job, |p| request(p, &m))?;
        let local = dir.path().join("01.mp3");
        m["revision"] = json!(1);
        m["tracks"][1]["id"] = json!("d".repeat(24));
        let result = update(dir.path(), &job, |p| {
            assert!(!p.starts_with("audio/b"));
            if p.starts_with("audio/d") {
                fs::write(&local, b"my edit")?;
            }
            request(p, &m)
        });
        assert!(result.is_err());
        m["title"] = json!("New album name");
        assert!(update(dir.path(), &job, |p| request(p, &m)).is_err());
        assert_eq!(fs::read(local)?, b"my edit");
        Ok(())
    }
    #[test]
    fn failed_or_stale_batch_preserves_previous_album() -> Result<()> {
        let (dir, job, mut m) = fixture();
        update(dir.path(), &job, |p| request(p, &m))?;
        let path = dir.path().join("01.mp3");
        let original = fs::read(&path)?;
        m["title"] = json!("Updated");
        assert!(
            update(dir.path(), &job, |p| {
                if p.starts_with("audio/c") {
                    bail!("revoked")
                }
                request(p, &m)
            })
            .is_err()
        );
        assert_eq!(fs::read(&path)?, original);
        let mut reads = 0;
        assert!(
            update(dir.path(), &job, |p| {
                if p == "manifest" {
                    reads += 1;
                    if reads > 1 {
                        m["revision"] = json!(2);
                    }
                }
                request(p, &m)
            })
            .is_err()
        );
        assert_eq!(fs::read(&path)?, original);
        assert_eq!(fs::read_dir(dir.path())?.count(), 3);
        fs::write(&path, b"local edit")?;
        assert!(update(dir.path(), &job, |p| request(p, &m)).is_err());
        assert_eq!(fs::read(path)?, b"local edit");
        Ok(())
    }
}
