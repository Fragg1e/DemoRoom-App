package app.demoroom.android;

import org.junit.Test;
import java.io.EOFException;
import java.io.IOException;
import java.net.SocketException;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.*;

public class RoomApiTest {
    @Test public void onlyExplicitListenLinksUseTheAnonymousEndpoint() {
        RoomApi api = new RoomApi("https://example.test");
        String token = "a".repeat(43);
        assertFalse(api.parseLink("/s/" + token).listenOnly());
        assertFalse(api.parseLink("/sets/" + token).listenOnly());
        assertEquals("/api/shared/listen/" + token, api.parseLink("/listen/" + token).apiPath());
        assertThrows(IllegalArgumentException.class, () -> api.parseLink("https://other.test/listen/" + token));
    }

    @Test public void retriesAnInterruptedReadOnce() throws Exception {
        AtomicInteger attempts = new AtomicInteger();
        String result = RoomApi.readWithRetry(() -> {
            if (attempts.incrementAndGet() == 1) throw new SocketException("Network changed");
            return "tracks";
        });
        assertEquals("tracks", result);
        assertEquals(2, attempts.get());
    }

    @Test public void stopsAfterSecondTruncatedResponse() {
        AtomicInteger attempts = new AtomicInteger();
        assertThrows(EOFException.class, () -> RoomApi.readWithRetry(() -> {
            attempts.incrementAndGet();
            throw new EOFException();
        }));
        assertEquals(2, attempts.get());
    }

    @Test public void doesNotRetryDenialsOrLocalErrors() {
        for (IOException failure : new IOException[]{new RoomApi.HttpError(403), new IOException("Disk full")}) {
            AtomicInteger attempts = new AtomicInteger();
            assertSame(failure, assertThrows(IOException.class, () -> RoomApi.readWithRetry(() -> {
                attempts.incrementAndGet();
                throw failure;
            })));
            assertEquals(1, attempts.get());
        }
    }
}
