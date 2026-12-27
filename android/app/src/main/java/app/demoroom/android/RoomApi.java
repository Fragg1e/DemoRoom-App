package app.demoroom.android;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.regex.Pattern;

final class RoomApi {
    private static final Pattern SHARE_PATH = Pattern.compile("/(s|sets|listen)/[A-Za-z0-9_-]{43}");
    private static final Pattern TRACK_ID = Pattern.compile("[0-9a-f]{24}");
    private static final int MAX_AUDIO_BYTES = 64 * 1024 * 1024;
    private final String origin;

    record Link(String path) {
        boolean listenOnly() {
            return path.startsWith("/listen/");
        }

        boolean isSet() {
            return path.startsWith("/sets/");
        }

        String apiPath() {
            if (listenOnly()) return "/api/shared" + path;
            return isSet() ? "/api/listening-sets/shared/" + path.substring(6) : "/api/shared/" + path.substring(3);
        }
    }

    record Track(String id, String title, int version, String audioPath, String audioAlternative) {}
    record Room(String title, List<Track> tracks, boolean accessRequired, boolean pending) {}

    static final class HttpError extends IOException {
        final int status;
        final boolean pending;
        final boolean verificationRequired;

        HttpError(int status) {
            this(status, false);
        }

        HttpError(int status, boolean pending) {
            this(status, pending, false);
        }

        HttpError(int status, boolean pending, boolean verificationRequired) {
            this.status = status;
            this.pending = pending;
            this.verificationRequired = verificationRequired;
        }
    }

    RoomApi(String origin) {
        this.origin = origin;
    }

    Link parseLink(String value) {
        URI uri = URI.create(value.trim());
        String path = uri.getRawPath();
        if (path == null || !SHARE_PATH.matcher(path).matches() || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException();
        }
        if (!uri.toString().equals(path) && !uri.toString().equals(origin + path)) {
            throw new IllegalArgumentException();
        }
        return new Link(path);
    }

    boolean register(String username, String email, String password) throws Exception {
        JSONObject data = new JSONObject().put("username", username).put("email", email).put("password", password);
        return json("/api/users/register", "POST", null, data).optBoolean("verificationRequired");
    }

    String login(String email, String password) throws Exception {
        JSONObject data = new JSONObject().put("email", email).put("password", password);
        return json("/api/users/login", "POST", null, data).getString("token");
    }

    // Only replay reads. A network handoff can invalidate DNS or an open socket.
    static <T> T readWithRetry(Callable<T> read) throws Exception {
        try {
            return read.call();
        } catch (UnknownHostException | SocketException | SocketTimeoutException | EOFException interrupted) {
            Thread.sleep(1000);
            return read.call();
        }
    }

    Room room(Link link, String token) throws Exception {
        try {
            JSONObject data = readWithRetry(() -> json(link.apiPath(), "GET", token, null));
            List<Track> tracks = new ArrayList<>();
            String title = data.getString("title");
            if (link.isSet()) {
                JSONArray items = data.getJSONArray("tracks");
                for (int index = 0; index < items.length(); index++) {
                    JSONObject item = items.getJSONObject(index);
                    String id = item.getString("id");
                    if (!TRACK_ID.matcher(id).matches()) throw new IOException("Invalid track");
                    tracks.add(track(item, link.apiPath() + "/tracks/" + id, id));
                }
            } else {
                tracks.add(track(data, link.apiPath(), null));
            }
            return new Room(title, tracks, false, false);
        } catch (HttpError error) {
            if (link.listenOnly() || link.isSet() || error.status != 403) throw error;
            return new Room("Private demo", Collections.emptyList(), true, error.pending);
        }
    }

    void requestAccess(Link link, String token) throws Exception {
        json(link.apiPath() + "/request", "POST", token, new JSONObject());
    }

    File audio(String audioPath, String token, File directory) throws Exception {
        return readWithRetry(() -> download(audioPath, token, directory));
    }

    private File download(String audioPath, String token, File directory) throws IOException {
        HttpURLConnection connection = connect(audioPath, "GET", token);
        File file = null;
        boolean complete = false;
        try {
            int status = responseCode(connection);
            if (status != 200) throw new HttpError(status);
            String header = connection.getContentType();
            String type = header == null ? "" : header.split(";", 2)[0].trim();
            String extension;
            if ("audio/mpeg".equalsIgnoreCase(type)) extension = ".mp3";
            else if ("audio/webm".equalsIgnoreCase(type)) extension = ".webm";
            else throw new IOException("Unsupported recording format");
            file = File.createTempFile("demoroom-", extension, directory);
            try (InputStream input = connection.getInputStream(); OutputStream output = new FileOutputStream(file)) {
                copy(input, output, MAX_AUDIO_BYTES);
            }
            long expected = connection.getContentLengthLong();
            if (file.length() < expected) throw new EOFException("Incomplete recording");
            if (file.length() == 0 || (expected >= 0 && file.length() > expected)) throw new IOException("Invalid recording size");
            complete = true;
            return file;
        } finally {
            connection.disconnect();
            if (!complete && file != null) file.delete();
        }
    }

    private Track track(JSONObject item, String path, String id) throws Exception {
        int version = item.getInt("versionNumber");
        if (version < 1) throw new IOException("Invalid version");
        return new Track(id, item.getString("title"), version, path + "/audio/" + version,
                item.optString("audioAlternative", ""));
    }

    private JSONObject json(String path, String method, String token, JSONObject body) throws Exception {
        HttpURLConnection connection = connect(path, method, token);
        try {
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setDoOutput(true);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(bytes);
                }
            }
            int status = responseCode(connection);
            if (status == 403 && path.startsWith("/api/shared/") && method.equals("GET")) {
                throw new HttpError(status, readJson(connection.getErrorStream()).optBoolean("pending"));
            }
            if (status == 403 && path.equals("/api/users/login")) {
                InputStream error = connection.getErrorStream();
                boolean verificationRequired = error != null &&
                        "EMAIL_VERIFICATION_REQUIRED".equals(readJson(error).optString("code"));
                throw new HttpError(status, false, verificationRequired);
            }
            if (status < 200 || status >= 300) throw new HttpError(status);
            if (status == 204 || (status == 202 && !path.equals("/api/users/register"))) return new JSONObject();
            return readJson(connection.getInputStream());
        } finally {
            connection.disconnect();
        }
    }

    private static int responseCode(HttpURLConnection connection) throws IOException {
        try {
            return connection.getResponseCode();
        } catch (javax.net.ssl.SSLHandshakeException | javax.net.ssl.SSLPeerUnverifiedException failure) {
            throw failure;
        } catch (IOException failure) {
            // Android can report a lost pooled connection as a plain IOException.
            SocketException lost = new SocketException("No response from server");
            lost.initCause(failure);
            throw lost;
        }
    }

    private JSONObject readJson(InputStream stream) throws Exception {
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            copy(input, output, 1024 * 1024);
            return new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    private HttpURLConnection connect(String path, String method, String token) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) URI.create(origin + path).toURL().openConnection();
        connection.setRequestMethod(method);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(15_000);
        if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
        return connection;
    }

    private static void copy(InputStream input, OutputStream output, int limit) throws IOException {
        if (input == null) throw new IOException("Empty response");
        byte[] buffer = new byte[16 * 1024];
        int total = 0;
        for (int count; (count = input.read(buffer)) != -1;) {
            total += count;
            if (total > limit) throw new IOException("Response too large");
            output.write(buffer, 0, count);
        }
    }
}
