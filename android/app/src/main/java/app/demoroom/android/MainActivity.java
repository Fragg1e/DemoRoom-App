package app.demoroom.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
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
    private boolean enteringLink;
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
        shell.setBackgroundColor(getColor(R.color.background));
        toolbar = row();
        toolbar.setPadding(dp(20), dp(6), dp(20), dp(6));
        toolbar.setMinimumHeight(dp(64));
        toolbar.setBackgroundColor(getColor(R.color.surface));
        shell.addView(toolbar);
        View divider = new View(this);
        divider.setBackgroundColor(getColor(R.color.border));
        shell.addView(divider, new LinearLayout.LayoutParams(-1, dp(1)));
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content = column();
        content.setPadding(dp(16), dp(16), dp(16), dp(32));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        playerBar = column();
        playerBar.setPadding(dp(20), dp(8), dp(20), dp(12));
        playerBar.setBackgroundColor(0xff201f22);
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
                enteringLink = false;
                message = "";
                if (token != null || incoming.listenOnly()) {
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
        drawContent();
        if (!BuildConfig.API_ORIGIN.isEmpty()) {
            button(content, "Help and reporting", false, false, this::openSupport);
        }
    }

    private void openSupport() {
        openWeb("/support");
    }

    private void openWeb(String path) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.API_ORIGIN + path)));
        } catch (ActivityNotFoundException error) {
            message = "A web browser is needed to open DemoRoom.";
            draw();
        }
    }

    private void drawContent() {
        if (BuildConfig.API_ORIGIN.isEmpty()) {
            text("This build needs a DemoRoom server.");
            return;
        }
        if (token == null && !enteringLink && (link == null || !link.listenOnly())) {
            LinearLayout auth = column();
            auth.setBackground(box(getColor(R.color.surface), getColor(R.color.border), 20));
            auth.setClipToOutline(true);
            auth.addView(new VinylView(this), new LinearLayout.LayoutParams(-1, dp(144)));
            content.addView(auth);
            LinearLayout form = column();
            form.setPadding(dp(22), dp(20), dp(22), dp(22));
            auth.addView(form);
            heading(form, registering ? "Create account" : "Log in");
            if (registering) button(form, "Privacy notice", false, false, () -> openWeb("/privacy"));
            if (link != null) label(form, "Your listening link will open after sign-in.", 15, getColor(R.color.muted));
            EditText username = registering ? field(form, "Username", usernameText, InputType.TYPE_CLASS_TEXT) : null;
            EditText email = field(form, "Email", emailText, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
            email.setAutofillHints(View.AUTOFILL_HINT_EMAIL_ADDRESS);
            EditText password = field(form, "Password", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            password.setAutofillHints(registering ? "newPassword" : View.AUTOFILL_HINT_PASSWORD);
            if (registering) label(form, "Use at least 12 characters. Try several unrelated words.", 14, getColor(R.color.muted));
            status(form);
            button(form, registering ? "Create account" : "Log in", true, true, () -> {
                emailText = email.getText().toString().trim();
                String secret = password.getText().toString();
                if (username != null) usernameText = username.getText().toString().trim();
                if (emailText.isEmpty()) {
                    email.setError("Enter your email address.");
                    email.requestFocus();
                    return;
                }
                if (secret.isEmpty()) {
                    password.setError("Enter your password.");
                    password.requestFocus();
                    return;
                }
                if (!registering) {
                    signIn(emailText, secret, false);
                    return;
                }
                if (username != null && (usernameText.isEmpty() || usernameText.length() > 100)) {
                    username.setError("Enter a username of up to 100 characters.");
                    username.requestFocus();
                    return;
                }
                String name = usernameText;
                String address = emailText;
                run("Creating account…", () -> api.register(name, address, secret), verificationRequired -> {
                    registering = false;
                    if (verificationRequired) message = "Check your inbox for a verification link. Use web login to resend it.";
                    else signIn(address, secret, true);
                }, "Could not create an account. Check your email and choose a strong password.");
            });
            button(form, registering ? "Back to log in" : "Create account", false, true, () -> {
                emailText = email.getText().toString().trim();
                registering = !registering;
                message = "";
                draw();
            });
            if (!registering) button(form, "Open listen-only link", false, true, () -> {
                enteringLink = true;
                link = null;
                message = "";
                draw();
            });
            if (!registering) button(form, "Open web login", false, true, () -> openWeb("/login"));
            return;
        }

        if (link == null) {
            jacket("LISTENING LINK", "Listen", null);
            LinearLayout panel = card(content);
            EditText address = field(panel, "Listening link", linkText, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
            status(panel);
            button(panel, "Open link", true, true, () -> {
                linkText = address.getText().toString();
                try {
                    link = api.parseLink(linkText);
                    enteringLink = false;
                    if (token == null && !link.listenOnly()) {
                        message = "";
                        draw();
                        return;
                    }
                    refresh();
                } catch (IllegalArgumentException error) {
                    message = "Enter a listening link from this DemoRoom server.";
                    draw();
                }
            });
            return;
        }

        if (room != null) {
            String type = link.isSet() ? "LISTENING SET" : link.listenOnly() ? "LISTEN ONLY" : "SHARED DEMO";
            String detail = null;
            if (!room.accessRequired() && !room.tracks().isEmpty()) {
                detail = link.isSet() ? room.tracks().size() + (room.tracks().size() == 1 ? " track" : " tracks")
                        : "Version " + room.tracks().get(0).version();
            }
            jacket(type, room.pending() ? "Pending approval" : room.title(), detail);
        }
        status(content);
        if (room != null) drawRoom();
        LinearLayout actions = column();
        LinearLayout.LayoutParams actionSize = new LinearLayout.LayoutParams(-1, -2);
        actionSize.topMargin = dp(12);
        content.addView(actions, actionSize);
        button(actions, token == null ? "Back to sign in" : "Open another link", false, true, () -> {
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
    }

    private void drawRoom() {
        if (room.accessRequired()) {
            LinearLayout panel = card(content);
            if (room.pending()) {
                label(panel, "Access request pending.", 16, getColor(R.color.muted));
            } else {
                label(panel, "Ask the creator to let you listen to this demo and future versions.", 16, getColor(R.color.text));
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
            if (activeTrack == null) button(content, "Play recording", true, true, () -> play(track, false));
            showAudioAlternative(content, track);
            return;
        }
        if (room.tracks().size() > 1) {
            button(content, "Play all", true, true, () -> play(room.tracks().get(0), true));
        }
        if (room.tracks().isEmpty()) {
            text("No recordings available.");
            return;
        }
        for (RoomApi.Track track : room.tracks()) {
            LinearLayout line = row();
            if (track != room.tracks().get(0)) {
                View divider = new View(this);
                divider.setBackgroundColor(getColor(R.color.border));
                content.addView(divider, new LinearLayout.LayoutParams(-1, dp(1)));
            }
            line.setPadding(0, dp(12), 0, dp(12));
            content.addView(line);
            ImageView sleeve = artwork(track);
            sleeve.setBackground(box(0xff232329, Color.TRANSPARENT, 6));
            sleeve.setClipToOutline(true);
            line.addView(sleeve, new LinearLayout.LayoutParams(dp(54), dp(54)));
            LinearLayout info = column();
            info.setPadding(dp(12), 0, 0, 0);
            line.addView(info, new LinearLayout.LayoutParams(0, -2, 1));
            TextView title = label(info, track.title(), 17, getColor(R.color.text));
            title.setTypeface(weight(700));
            label(info, "Version " + track.version(), 14, getColor(R.color.muted)).setTypeface(Typeface.MONOSPACE);
            Button play = button(line, "Play", false, false, () -> play(track, false));
            play.setContentDescription("Play " + track.title());
            showAudioAlternative(info, track);
        }
    }

    private void showAudioAlternative(LinearLayout parent, RoomApi.Track track) {
        if (track.audioAlternative().isBlank()) return;
        TextView title = label(parent, "Audio text alternative", 16, getColor(R.color.text));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) title.setAccessibilityHeading(true);
        label(parent, track.audioAlternative(), 16, getColor(R.color.text)).setTextIsSelectable(true);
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
                    } else if (request == audioRequest && error instanceof RoomApi.HttpError response
                            && (response.status == 403 || response.status == 404)) {
                        refresh();
                        return;
                    } else if (registering && error instanceof RoomApi.HttpError response && response.status == 409) {
                        message = "This email is already registered. Log in to continue.";
                    } else if (error instanceof RoomApi.HttpError response && response.verificationRequired) {
                        message = "Verify your email address, then log in. Use web login to resend the link.";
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
        name.setText(R.string.app_name);
        name.setTextColor(getColor(R.color.text));
        name.setTextSize(24);
        name.setTypeface(weight(850));
        name.setLetterSpacing(-0.06f);
        name.setPadding(dp(8), 0, dp(8), 0);
        toolbar.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
        if (token != null) button(toolbar, "Log out", false, false, this::signOut);
        else if (enteringLink) button(toolbar, "Log in", false, false, () -> {
            enteringLink = false;
            message = "";
            draw();
        });
    }

    private void drawPlayer() {
        timer.removeCallbacks(updateProgress);
        playerBar.removeAllViews();
        playerBar.setVisibility(activeTrack == null ? View.GONE : View.VISIBLE);
        if (activeTrack == null) return;
        LinearLayout nowPlaying = row();
        playerBar.addView(nowPlaying);
        TextView title = label(nowPlaying, activeTrack.title(), 17, 0xfffff9ee);
        title.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1));
        title.setMaxLines(1);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setTypeface(weight(750));
        label(nowPlaying, "Version " + activeTrack.version(), 14, 0xffdedad3).setTypeface(Typeface.MONOSPACE);
        seekBar = new SeekBar(this);
        seekBar.setContentDescription("Playback position");
        seekBar.setEnabled(ready);
        seekBar.setMax(ready ? player.getDuration() : 1);
        seekBar.setProgressTintList(ColorStateList.valueOf(ACTION));
        seekBar.setThumbTintList(ColorStateList.valueOf(ACTION));
        seekBar.setMinimumHeight(dp(48));
        playerBar.addView(seekBar);
        LinearLayout controls = row();
        playerBar.addView(controls);
        time = label(controls, "", 13, 0xffdedad3);
        time.setTypeface(Typeface.MONOSPACE);
        time.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1));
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

    private void jacket(String type, String title, String detail) {
        LinearLayout cover = row();
        cover.setBackground(box(0xff232329, Color.TRANSPARENT, 8));
        cover.setClipToOutline(true);
        cover.setMinimumHeight(dp(146));
        content.addView(cover);
        LinearLayout caption = column();
        caption.setPadding(dp(16), dp(14), dp(8), dp(16));
        cover.addView(caption, new LinearLayout.LayoutParams(0, -2, 7));
        TextView tag = label(caption, type, 13, 0xffff997e);
        tag.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        tag.setLetterSpacing(0.10f);
        heading(caption, title).setTextColor(0xfffff9ee);
        if (detail != null) label(caption, detail, 14, 0xffd3ced2).setTypeface(Typeface.MONOSPACE);
        cover.addView(new VinylView(this), new LinearLayout.LayoutParams(0, -1, 3));
    }

    private ImageView artwork(RoomApi.Track track) {
        ImageView artwork = new ImageView(this);
        String id = track.id();
        int print = id == null ? 0 : Character.digit(id.charAt(id.length() - 1), 16);
        artwork.setImageResource(switch (print % 4) {
            case 1 -> R.drawable.sleeve_waves;
            case 2 -> R.drawable.sleeve_dots;
            case 3 -> R.drawable.sleeve_sun;
            default -> R.drawable.pressing;
        });
        artwork.setScaleType(ImageView.ScaleType.CENTER_CROP);
        artwork.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return artwork;
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout card = column();
        card.setBackground(box(getColor(R.color.surface), getColor(R.color.border), 16));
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

    private TextView heading(LinearLayout parent, String value) {
        TextView heading = label(parent, value, 34, getColor(R.color.text));
        heading.setTypeface(weight(800));
        heading.setLetterSpacing(-0.045f);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) heading.setAccessibilityHeading(true);
        return heading;
    }

    private TextView text(String value) {
        return label(content, value, 16, getColor(R.color.text));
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
        TextView title = label(parent, label, 15, getColor(R.color.text));
        title.setTypeface(weight(650));
        EditText field = new EditText(this);
        field.setId(View.generateViewId());
        title.setLabelFor(field.getId());
        field.setSingleLine();
        field.setInputType(type);
        field.setText(value);
        field.setTextSize(16);
        field.setTypeface(font);
        field.setTextColor(getColor(R.color.text));
        field.setPadding(dp(12), dp(10), dp(12), dp(10));
        field.setMinimumHeight(dp(48));
        GradientDrawable idle = box(getColor(R.color.background), 0xff888480, 10);
        android.graphics.drawable.StateListDrawable background = new android.graphics.drawable.StateListDrawable();
        background.addState(new int[]{android.R.attr.state_focused}, box(getColor(R.color.background), getColor(R.color.accent), 10));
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
        button.setStateListAnimator(null);
        button.setElevation(0);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(15);
        button.setTypeface(weight(750));
        button.setTextColor(primary ? ACTION_TEXT : getColor(R.color.text));
        button.setMinimumHeight(dp(48));
        button.setMinHeight(dp(48));
        button.setMinimumWidth(dp(48));
        button.setMinWidth(dp(48));
        button.setPadding(dp(13), dp(6), dp(13), dp(6));
        int fill = primary ? ACTION : getColor(R.color.surface);
        GradientDrawable shape = box(fill, primary ? ACTION : getColor(R.color.border), 10);
        GradientDrawable focused = box(fill, primary ? ACTION_TEXT : getColor(R.color.accent), 10);
        focused.setStroke(dp(3), primary ? ACTION_TEXT : getColor(R.color.accent));
        android.graphics.drawable.StateListDrawable background = new android.graphics.drawable.StateListDrawable();
        background.addState(new int[]{android.R.attr.state_focused}, focused);
        background.addState(new int[]{}, shape);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x26000000), background, null));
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
        TextView status = label(parent, message, 16, busy ? getColor(R.color.muted) : getColor(R.color.error));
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
