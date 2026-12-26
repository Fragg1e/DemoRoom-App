use super::{
    Client, Command, Event, Job, Result, Session, ensure, export, fetch, http_status, music,
    save_new, sync,
};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, RecvTimeoutError, Sender},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

// One writer for managed folders. A newer configuration cancels the previous
// scan between requests. Manual exports never hold the playback command queue.
pub(super) struct Background {
    queue: Sender<(Vec<Job>, Arc<AtomicBool>)>,
    scan: JoinHandle<()>,
    cancelled: Arc<AtomicBool>,
    transfer: Option<JoinHandle<()>>,
    signed_out: Arc<AtomicBool>,
}

impl Background {
    pub fn new(client: Client, events: Sender<Event>) -> Self {
        let (queue, rx) = mpsc::channel::<(Vec<Job>, Arc<AtomicBool>)>();
        let scan = thread::spawn(move || {
            let Ok(mut batch) = rx.recv() else { return };
            loop {
                while let Ok(newer) = rx.try_recv() {
                    batch = newer;
                }
                let (jobs, cancelled) = &batch;
                let mut status = vec![];
                for job in jobs {
                    if cancelled.load(Ordering::Acquire) {
                        break;
                    }
                    let message = match sync::update(&music().join(&job.folder), job, |path| {
                        ensure!(!cancelled.load(Ordering::Acquire), "Sync cancelled");
                        let req = client
                            .get(format!("{}/api/sync/{path}", job.origin))
                            .header("Authorization", format!("Sync {}", job.token));
                        let bytes = fetch(req)?;
                        ensure!(!cancelled.load(Ordering::Acquire), "Sync cancelled");
                        Ok(bytes)
                    }) {
                        Ok(()) if job.latest => "Following latest".into(),
                        Ok(()) => "Saved mixes".into(),
                        Err(e) if http_status(&e) == Some(401) => "Reconnect to resume".into(),
                        Err(e) => format!("Retrying · {e}"),
                    };
                    status.push((job.id.clone(), job.title.clone(), message));
                }
                if !cancelled.load(Ordering::Acquire) && events.send(Event::Status(status)).is_err()
                {
                    break;
                }
                match rx.recv_timeout(Duration::from_secs(30)) {
                    Ok(next) => batch = next,
                    Err(RecvTimeoutError::Disconnected) => break,
                    Err(RecvTimeoutError::Timeout) => {}
                }
            }
        });
        Self {
            queue,
            scan,
            cancelled: Arc::default(),
            transfer: None,
            signed_out: Arc::default(),
        }
    }

    pub fn check(&mut self, jobs: &[Job]) -> Result<()> {
        self.cancelled.store(true, Ordering::Release);
        self.cancelled = Arc::default();
        self.queue
            .send((jobs.to_vec(), self.cancelled.clone()))
            .map_err(|_| anyhow::anyhow!("Restart DemoRoom to resume sync"))
    }

    pub fn logout(&mut self) {
        self.signed_out.store(true, Ordering::Release);
        self.signed_out = Arc::default();
    }

    pub fn download(
        &mut self,
        client: Client,
        session: &Session,
        cmd: Command,
        events: Sender<Event>,
    ) -> Result<()> {
        ensure!(
            self.transfer.as_ref().is_none_or(|t| t.is_finished()),
            "A download is already running"
        );
        let origin = session.origin.clone();
        let token = session.token.clone();
        let cancelled = self.signed_out.clone();
        events.send(Event::Message("Downloading in the background…".into()))?;
        self.transfer = Some(thread::spawn(move || {
            let get = |path: &str| {
                ensure!(!cancelled.load(Ordering::Acquire), "Cancelled");
                let bytes = fetch(
                    client
                        .get(format!("{origin}/api/{path}"))
                        .bearer_auth(&token),
                )?;
                ensure!(!cancelled.load(Ordering::Acquire), "Cancelled");
                Ok(bytes)
            };
            let result = match cmd {
                Command::Export(row, to) => export(&row, &to, &cancelled, get),
                Command::Download(path, to) => get(&path).and_then(|bytes| {
                    use std::io::Write;
                    save_new(&to, &cancelled, |f| Ok(f.write_all(&bytes)?))
                }),
                _ => unreachable!(),
            };
            if !cancelled.load(Ordering::Acquire) {
                let message = if result.is_ok() {
                    "Download complete"
                } else {
                    "Download failed. Check access and choose a new filename."
                };
                let _ = events.send(Event::Message(message.into()));
            }
        }));
        Ok(())
    }

    pub fn shutdown(mut self) {
        self.logout();
        self.cancelled.store(true, Ordering::Release);
        drop(self.queue);
        let _ = self.scan.join();
        if let Some(task) = self.transfer {
            let _ = task.join();
        }
    }
}
