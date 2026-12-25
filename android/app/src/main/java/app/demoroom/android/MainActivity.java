package app.demoroom.android;

import android.app.Activity;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.Gravity;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

public final class MainActivity extends Activity {
    private static final int BACKGROUND = 0xff111215;
    private static final int SURFACE = 0xff1b1c21;
    private static final int TEXT = 0xfffaf6ef;
    private static final int MUTED = 0xffb6b5ba;
    private static final int BORDER = 0xff34353b;
    private static final int ACCENT = 0xffff926e;
    private static final int ACTION = 0xffff714a;
    private static final int ACTION_TEXT = 0xff20130e;
    private final RoomApi api = new RoomApi(BuildConfig.API_ORIGIN);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private LinearLayout content;
    private LinearLayout toolbar;
    private LinearLayout playerBar;
    private Typeface font;
    private RoomApi.Link link;
    private RoomApi.Room room;
    private RoomApi.Track activeTrack;
    private String token;
    private String linkText = "";
    private String emailText = "";
    private String usernameText = "";
    private boolean registering;
    private String message = "";
    private boolean busy;
    private boolean ready;
    private boolean foreground;
    private int generation;
    private int audioRequest;
    private MediaPlayer player;
    private Button pauseButton;
    private SeekBar seekBar;
    private TextView time;
    private final Runnable updateProgress = new Runnable() {
        @Override
        public void run() {
            if (ready && player != null && seekBar != null) {
                if (!seekBar.isPressed()) showPosition(player.getCurrentPosition());
                timer.postDelayed(this, 1_000);
            }
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        font = getResources().getFont(R.font.dm_sans);
        LinearLayout shell = column();
        shell.setBackgroundColor(BACKGROUND);
        toolbar = row();
        toolbar.setPadding(dp(20), dp(6), dp(20), dp(6));
        toolbar.setMinimumHeight(dp(64));
        toolbar.setBackgroundColor(SURFACE);
        shell.addView(toolbar);
        View divider = new View(this);
        divider.setBackgroundColor(BORDER);
        shell.addView(divider, new LinearLayout.LayoutParams(-1, dp(1)));
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content = column();
        content.setPadding(dp(20), dp(24), dp(20), dp(32));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        playerBar = column();
        playerBar.setPadding(dp(20), dp(8), dp(20), dp(12));
        playerBar.setBackgroundColor(SURFACE);
        shell.addView(playerBar);
        shell.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            }
            return insets;
        });
        setContentView(shell);
        receiveLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        receiveLink(intent);
    }

    private void receiveLink(Intent intent) {
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            CharSequence shared = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            setIntent(new Intent());
            try {
                if (shared == null || shared.length() > 2048) throw new IllegalArgumentException();
                RoomApi.Link incoming = api.parseLink(shared.toString());
                generation++;
                stopAudio();
                busy = false;
                room = null;
                link = incoming;
                message = "";
                if (token != null) {
                    refresh();
                    return;
                }
            } catch (IllegalArgumentException error) {
                message = "Share a single listening link from this DemoRoom server.";
            }
        }
        draw();
    }

    @Override
    protected void onStart() {
        super.onStart();
        foreground = true;
    }

    @Override
    protected void onStop() {
        foreground = false;
        // Invalidate a download even if the user returns before it finishes.
        if (busy && audioRequest == generation) {
            generation++;
            busy = false;
            message = "";
            draw();
        } else if (player != null) {
            stopAudio();
            draw();
        }
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        generation++;
        timer.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        stopAudio();
        super.onDestroy();
    }

    private void draw() {
        content.removeAllViews();
        drawToolbar();
        drawPlayer();
        if (BuildConfig.API_ORIGIN.isEmpty()) {
            text("This build needs a DemoRoom server.");
            return;
        }
        if (token == null) {
            LinearLayout auth = column();
            auth.setBackground(box(SURFACE, BORDER, 20));
            auth.setClipToOutline(true);
            auth.addView(artwork(), new LinearLayout.LayoutParams(-1, dp(128)));
            content.addView(auth);
            LinearLayout form = column();
            form.setPadding(dp(22), dp(20), dp(22), dp(22));
            auth.addView(form);
            heading(form, registering ? "Create account" : "Log in");
            if (link != null) label(form, "Your listening link will open after sign-in.", 15, MUTED);
            EditText username = registering ? field(form, "Username", usernameText, InputType.TYPE_CLASS_TEXT) : null;
            EditText email = field(form, "Email", emailText, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
            email.setAutofillHints(View.AUTOFILL_HINT_EMAIL_ADDRESS);
            EditText password = field(form, "Password", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            password.setAutofillHints(registering ? "newPassword" : View.AUTOFILL_HINT_PASSWORD);
            if (registering) label(form, "Use at least 12 characters. Try several unrelated words.", 14, MUTED);
            status(form);
            button(form, registering ? "Create account" : "Log in", true, true, () -> {
                emailText = email.getText().toString().trim();
                String secret = password.getText().toString();
                if (username != null) usernameText = username.getText().toString().trim();
                if (emailText.isEmpty() || secret.isEmpty()) {
                    message = "Enter your email and password.";
                    draw();
                    return;
                }
                if (!registering) {
                    signIn(emailText, secret, false);
                    return;
                }
                if (usernameText.isEmpty() || usernameText.length() > 100) {
                    message = "Enter a username of up to 100 characters.";
                    draw();
                    return;
                }
                String name = usernameText;
                String address = emailText;
                run("Creating account…", () -> {
                    api.register(name, address, secret);
                    return address;
                }, registered -> {
                    registering = false;
                    signIn(registered, secret, true);
                }, "Could not create an account. Check your email and choose a strong password.");
            });
            button(form, registering ? "Back to log in" : "Create account", false, true, () -> {
                emailText = email.getText().toString().trim();
                registering = !registering;
                message = "";
                draw();
            });
            return;
        }

        if (link == null) {
            heading(content, "Listen");
            LinearLayout panel = card(content);
            EditText address = field(panel, "Listening link", linkText, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
            status(panel);
            button(panel, "Open link", true, true, () -> {
                linkText = address.getText().toString();
                try {
                    link = api.parseLink(linkText);
                    refresh();
                } catch (IllegalArgumentException error) {
                    message = "Enter a listening link from this DemoRoom server.";
                    draw();
                }
            });
            return;
        }

        if (room != null) {
            if (link.isSet()) heading(content, room.title());
            else jacket();
        }
        LinearLayout actions = column();
        LinearLayout.LayoutParams actionSize = new LinearLayout.LayoutParams(-1, -2);
        actionSize.topMargin = dp(12);
        content.addView(actions, actionSize);
        button(actions, "Open another link", false, true, () -> {
            generation++;
            busy = false;
            stopAudio();
            link = null;
            linkText = "";
            room = null;
            message = "";
            draw();
        });
        button(actions, "Refresh access", false, true, this::refresh);
        status(content);
        if (room == null) return;
        if (room.accessRequired()) {
            LinearLayout panel = card(content);
            if (room.pending()) {
                label(panel, "Access request pending.", 16, MUTED);
            } else {
                label(panel, "Ask the creator to let you listen to this demo and future versions.", 16, TEXT);
                button(panel, "Request access", true, false, () -> {
                    RoomApi.Link current = link;
                    String session = token;
                    run("Requesting access…", () -> {
                        api.requestAccess(current, session);
                        return api.room(current, session);
                    }, result -> room = result, "Could not request access. Try again.");
                });
            }
            return;
        }
        if (!link.isSet() && !room.tracks().isEmpty()) {
            RoomApi.Track track = room.tracks().get(0);
            button(content, "Play recording", true, false, () -> play(track, false));
            return;
        }
        if (room.tracks().size() > 1) {
            button(content, "Play all", true, true, () -> play(room.tracks().get(0), true));
        }
        LinearLayout tracks = card(content);
        for (RoomApi.Track track : room.tracks()) {
            LinearLayout line = row();
            tracks.addView(line);
            LinearLayout info = column();
            line.addView(info, new LinearLayout.LayoutParams(0, -2, 1));
            TextView title = label(info, track.title(), 17, TEXT);
            title.setTypeface(weight(700));
            label(info, "Version " + track.version(), 14, MUTED);
            Button play = button(line, "Play", true, false, () -> play(track, false));
            play.setContentDescription("Play " + track.title());
        }
    }

    private void signIn(String email, String secret, boolean created) {
        run("Signing in…", () -> api.login(email, secret), session -> {
            token = session;
            scheduleExpiry(session);
            usernameText = "";
            if (link != null) refresh();
        }, created ? "Account created. Log in to continue." : "Could not sign in. Check your email and password.");
    }

    private void refresh() {
        stopAudio();
        room = null;
        RoomApi.Link current = link;
        String session = token;
        run("Checking access…", () -> api.room(current, session), result -> room = result,
                "Could not open this listening link.");
    }

    private void play(RoomApi.Track track, boolean continuous) {
        stopAudio();
        String session = token;
        run("Loading recording…", () -> api.audio(track.audioPath(), session, getCacheDir()), file -> {
            try (FileInputStream source = new FileInputStream(file)) {
                if (!foreground) return;
                MediaPlayer media = new MediaPlayer();
                player = media;
                activeTrack = track;
                media.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
                media.setOnPreparedListener(prepared -> {
                    if (prepared != player || !foreground) return;
                    ready = true;
                    prepared.start();
                    draw();
                });
                media.setOnCompletionListener(ended -> {
                    if (ended != player || !foreground) return;
                    int next = room.tracks().indexOf(track) + 1;
                    if (continuous && next > 0 && next < room.tracks().size()) {
                        play(room.tracks().get(next), true);
                    } else draw();
                });
                media.setOnErrorListener((failed, what, extra) -> {
                    if (failed == player) audioError();
                    return true;
                });
                media.setDataSource(source.getFD());
                media.prepareAsync();
            } catch (Exception error) {
                audioError();
            } finally {
                file.delete();
            }
        }, "Could not play this recording. Refresh access and try again.");
        audioRequest = generation;
    }

    private void pauseOrResume() {
        if (!ready || player == null) return;
        if (player.isPlaying()) {
            player.pause();
            pauseButton.setText(R.string.resume);
        } else {
            player.start();
            pauseButton.setText(R.string.pause);
        }
    }

    private void audioError() {
        stopAudio();
        message = "Could not play this recording.";
        draw();
    }

    private void stopAudio() {
        timer.removeCallbacks(updateProgress);
        if (player != null) player.release();
        player = null;
        ready = false;
        activeTrack = null;
    }

    private void signOut() {
        generation++;
        timer.removeCallbacksAndMessages(null);
        busy = false;
        stopAudio();
        token = null;
        link = null;
        linkText = "";
        room = null;
        message = "";
        draw();
    }

    private void scheduleExpiry(String session) {
        timer.removeCallbacksAndMessages(null);
        try {
            String payload = session.split("\\.")[1];
            byte[] decoded = Base64.decode(payload, Base64.URL_SAFE | Base64.NO_WRAP);
            long expiresAt = new JSONObject(new String(decoded, StandardCharsets.UTF_8)).getLong("exp");
            long delay = Math.max(0, Math.multiplyExact(expiresAt, 1000) - System.currentTimeMillis());
            timer.postDelayed(() -> {
                if (session.equals(token)) expireSession();
            }, delay);
        } catch (Exception ignored) {
            // The server checks expiry on every request.
        }
    }

    private void expireSession() {
        generation++;
        timer.removeCallbacksAndMessages(null);
        busy = false;
        stopAudio();
        token = null;
        room = null;
        message = "Your session expired. Sign in again.";
        draw();
    }

    private interface Job<T> {
        T execute() throws Exception;
    }

    private <T> void run(String progress, Job<T> job, Consumer<T> success, String errorMessage) {
        int request = ++generation;
        busy = true;
        message = progress;
        draw();
        worker.execute(() -> {
            try {
                T result = job.execute();
                runOnUiThread(() -> {
                    if (request != generation) {
                        if (result instanceof File file) file.delete();
                        return;
                    }
                    busy = false;
                    message = "";
                    success.accept(result);
                    draw();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (request != generation) return;
                    busy = false;
                    if (error instanceof RoomApi.HttpError response && response.status == 401 && token != null) {
                        expireSession();
                        return;
                    } else if (registering && error instanceof RoomApi.HttpError response && response.status == 409) {
                        message = "This email is already registered. Log in to continue.";
                    } else {
                        message = errorMessage;
                    }
                    draw();
                });
            }
        });
    }

    private void drawToolbar() {
        toolbar.removeAllViews();
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.ic_demoroom);
        toolbar.addView(mark, new LinearLayout.LayoutParams(dp(32), dp(32)));
        TextView name = new TextView(this);
        SpannableString wordmark = new SpannableString("DemoRoom");
        wordmark.setSpan(new ForegroundColorSpan(ACCENT), 4, 8, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        name.setText(wordmark);
        name.setTextColor(TEXT);
        name.setTextSize(24);
        name.setTypeface(weight(850));
        name.setLetterSpacing(-0.06f);
        name.setPadding(dp(8), 0, dp(8), 0);
        toolbar.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
        if (token != null) button(toolbar, "Log out", false, false, this::signOut);
    }

    private void drawPlayer() {
        timer.removeCallbacks(updateProgress);
        playerBar.removeAllViews();
        playerBar.setVisibility(activeTrack == null ? View.GONE : View.VISIBLE);
        if (activeTrack == null) return;
        TextView title = label(playerBar, activeTrack.title(), 17, TEXT);
        title.setMaxLines(1);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setTypeface(weight(750));
        label(playerBar, "Version " + activeTrack.version(), 14, MUTED);
        seekBar = new SeekBar(this);
        seekBar.setContentDescription("Playback position");
        seekBar.setEnabled(ready);
        seekBar.setMax(ready ? player.getDuration() : 1);
        playerBar.addView(seekBar);
        time = label(playerBar, "", 13, MUTED);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar bar, int position, boolean fromUser) {
                if (ready && fromUser) player.seekTo(position);
            }

            @Override
            public void onStartTrackingTouch(SeekBar bar) {}

            @Override
            public void onStopTrackingTouch(SeekBar bar) {}
        });
        if (ready) updateProgress.run();
        LinearLayout controls = row();
        playerBar.addView(controls);
        pauseButton = button(controls, getString(ready && player.isPlaying() ? R.string.pause : R.string.resume),
                true, false, this::pauseOrResume);
        pauseButton.setEnabled(ready);
        button(controls, "Stop", false, false, () -> {
            stopAudio();
            draw();
        });
    }

    private void showPosition(int position) {
        if (seekBar.getProgress() != position) seekBar.setProgress(position);
        String elapsed = formatTime(position) + " / " + formatTime(seekBar.getMax());
        if (!elapsed.contentEquals(time.getText())) time.setText(elapsed);
    }

    private String formatTime(int milliseconds) {
        int seconds = milliseconds / 1000;
        return String.format(Locale.getDefault(), "%d:%02d", seconds / 60, seconds % 60);
    }

    private void jacket() {
        LinearLayout cover = row();
        cover.setBackground(box(0xff232329, Color.TRANSPARENT, 20));
        cover.setClipToOutline(true);
        content.addView(cover);
        LinearLayout caption = column();
        caption.setPadding(dp(20), dp(14), dp(12), dp(16));
        cover.addView(caption, new LinearLayout.LayoutParams(0, -2, 3));
        TextView label = label(caption, "SHARED DEMO", 13, ACCENT);
        label.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        label.setLetterSpacing(0.10f);
        heading(caption, room.pending() ? "Pending approval" : room.title());
        if (!room.tracks().isEmpty()) {
            label(caption, "Version " + room.tracks().get(0).version(), 15, 0xffd3ced2);
        }
        cover.addView(artwork(), new LinearLayout.LayoutParams(0, -1, 1));
    }

    private ImageView artwork() {
        ImageView artwork = new ImageView(this);
        artwork.setImageResource(R.drawable.pressing);
        artwork.setScaleType(ImageView.ScaleType.CENTER_CROP);
        artwork.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return artwork;
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout card = column();
        card.setBackground(box(SURFACE, BORDER, 16));
        card.setPadding(dp(16), dp(10), dp(16), dp(14));
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, -2);
        size.topMargin = dp(12);
        parent.addView(card, size);
        return card;
    }

    private LinearLayout column() {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        return column;
    }

    private LinearLayout row() {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        return row;
    }

    private void heading(LinearLayout parent, String value) {
        TextView heading = label(parent, value, 34, TEXT);
        heading.setTypeface(weight(800));
        heading.setLetterSpacing(-0.045f);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) heading.setAccessibilityHeading(true);
    }

    private TextView text(String value) {
        return label(content, value, 16, TEXT);
    }

    private TextView label(LinearLayout parent, String value, int size, int color) {
        TextView label = new TextView(this);
        label.setText(value);
        label.setTextColor(color);
        label.setTextSize(size);
        label.setTypeface(font);
        label.setPadding(0, dp(5), 0, dp(5));
        parent.addView(label);
        return label;
    }

    private EditText field(LinearLayout parent, String label, String value, int type) {
        TextView title = label(parent, label, 15, TEXT);
        title.setTypeface(weight(650));
        EditText field = new EditText(this);
        field.setId(View.generateViewId());
        title.setLabelFor(field.getId());
        field.setSingleLine();
        field.setInputType(type);
        field.setText(value);
        field.setTextSize(16);
        field.setTypeface(font);
        field.setTextColor(TEXT);
        field.setPadding(dp(12), dp(10), dp(12), dp(10));
        field.setMinimumHeight(dp(48));
        GradientDrawable idle = box(BACKGROUND, 0xff777881, 10);
        android.graphics.drawable.StateListDrawable background = new android.graphics.drawable.StateListDrawable();
        background.addState(new int[]{android.R.attr.state_focused}, box(BACKGROUND, ACCENT, 10));
        background.addState(new int[]{}, idle);
        field.setBackground(background);
        field.setEnabled(!busy);
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, -2);
        size.bottomMargin = dp(12);
        parent.addView(field, size);
        return field;
    }

    private Button button(LinearLayout parent, String label, boolean primary, boolean fullWidth, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(15);
        button.setTypeface(weight(750));
        button.setTextColor(primary ? ACTION_TEXT : TEXT);
        button.setMinimumHeight(dp(48));
        button.setMinHeight(dp(48));
        button.setMinimumWidth(dp(48));
        button.setMinWidth(dp(48));
        button.setPadding(dp(13), dp(6), dp(13), dp(6));
        GradientDrawable shape = box(primary ? ACTION : SURFACE, primary ? ACTION : BORDER, 10);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff), shape, null));
        button.setEnabled(!busy);
        if (busy) button.setAlpha(0.65f);
        button.setOnClickListener(view -> action.run());
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(fullWidth ? -1 : -2, -2);
        if (parent.getOrientation() == LinearLayout.HORIZONTAL) size.setMarginStart(dp(6));
        else size.topMargin = dp(6);
        parent.addView(button, size);
        return button;
    }

    private void status(LinearLayout parent) {
        if (message.isEmpty()) return;
        TextView status = label(parent, message, 16, busy ? MUTED : 0xffffaaa7);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    private GradientDrawable box(int fill, int border, int radius) {
        GradientDrawable box = new GradientDrawable();
        box.setColor(fill);
        box.setCornerRadius(dp(radius));
        box.setStroke(dp(1), border);
        return box;
    }

    private Typeface weight(int value) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return Typeface.create(font, value, false);
        return Typeface.create(font, value >= 650 ? Typeface.BOLD : Typeface.NORMAL);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
