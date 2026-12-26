//! The server delivers listening copies as WebM/Opus. Decode one packet at a
//! time so playback doesn't need a full uncompressed copy in memory.
use super::*;
use anyhow::{Context, ensure};
use symphonia::core::{
    codecs::CODEC_TYPE_OPUS,
    formats::{FormatReader, SeekMode, SeekTo},
    io::MediaSourceStream,
    probe::Hint,
};
pub struct Listening {
    reader: Box<dyn FormatReader>,
    decoder: opus_decoder::OpusDecoder,
    channels: u16,
    track: u32,
    duration: Option<Duration>,
    pcm: Vec<i16>,
    offset: usize,
    end: usize,
}
impl Listening {
    pub fn new(bytes: Vec<u8>) -> anyhow::Result<Self> {
        let stream = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
        let reader = symphonia::default::get_probe()
            .format(
                Hint::new().with_extension("webm"),
                stream,
                &Default::default(),
                &Default::default(),
            )?
            .format;
        let track = reader.default_track().context("Missing listening track")?;
        let params = &track.codec_params;
        ensure!(
            params.codec == CODEC_TYPE_OPUS,
            "Unsupported listening copy"
        );
        let channels = params
            .extra_data
            .as_deref()
            .and_then(|d| d.strip_prefix(b"OpusHead"))
            .and_then(|d| d.get(1))
            .copied()
            .context("Missing Opus channel count")? as usize;
        ensure!((1..=2).contains(&channels), "Expected mono or stereo");
        let decoder = opus_decoder::OpusDecoder::new(48000, channels)?;
        let duration = params.time_base.zip(params.n_frames).map(|(tb, frames)| {
            let t = tb.calc_time(frames);
            Duration::from_secs_f64(t.seconds as f64 + t.frac)
        });
        let mut source = Self {
            track: track.id,
            reader,
            channels: channels as u16,
            duration,
            pcm: vec![0; decoder.max_frame_size_per_channel() * channels],
            decoder,
            offset: 0,
            end: 0,
        };
        source.refill()?;
        Ok(source)
    }
    fn refill(&mut self) -> anyhow::Result<()> {
        loop {
            let packet = self.reader.next_packet()?;
            if packet.track_id() != self.track {
                continue;
            }
            self.end = self.decoder.decode(&packet.data, &mut self.pcm, false)?
                * usize::from(self.channels);
            self.offset = 0;
            if self.end > 0 {
                return Ok(());
            }
        }
    }
}
impl Iterator for Listening {
    type Item = i16;
    fn next(&mut self) -> Option<i16> {
        if self.offset == self.end {
            self.refill().ok()?;
        }
        self.offset += 1;
        Some(self.pcm[self.offset - 1])
    }
}
impl Source for Listening {
    fn current_frame_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> u16 {
        self.channels
    }
    fn sample_rate(&self) -> u32 {
        48000
    }
    fn total_duration(&self) -> Option<Duration> {
        self.duration
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        self.reader
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time: pos.into(),
                    track_id: Some(self.track),
                },
            )
            .map_err(|_| rodio::source::SeekError::NotSupported {
                underlying_source: "WebM",
            })?;
        self.decoder.reset();
        self.offset = 0;
        self.end = 0;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn listening_copy_decodes() {
        let mut audio = Listening::new(include_bytes!("../assets/test.webm").to_vec()).unwrap();
        assert_eq!(audio.channels(), 2);
        assert!(audio.by_ref().take(4000).any(|s| s != 0));
        assert!(audio.count() > 4000);
    }
}
