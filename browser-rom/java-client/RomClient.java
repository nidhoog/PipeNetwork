import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class RomClient {
    private static final String RUNS_PATH = "/api/v1/runs";
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(15);
    private static final Duration DOWNLOAD_TIMEOUT = Duration.ofMinutes(2);
    private static final Duration JOB_TIMEOUT = Duration.ofMinutes(5);
    private static final long POLL_INTERVAL_NS = TimeUnit.MILLISECONDS.toNanos(750);
    private static final List<String> GEOMETRY_KEYS = List.of("fluid_mesh", "solid_mesh", "integration_point_info");
    private static final List<String> RESULT_KEYS = List.of("rom_pressure", "fluid_pressure", "fluid_wall_pressure",
            "mapped_pressure", "displacement", "stress", "strain", "von_mises");

    private final URI origin;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();

    private RomClient(String origin) {
        this.origin = URI.create(origin);
        if (!("http".equals(this.origin.getScheme()) || "https".equals(this.origin.getScheme()))
                || this.origin.getHost() == null || this.origin.getUserInfo() != null
                || this.origin.getQuery() != null || this.origin.getFragment() != null
                || !(this.origin.getPath().isEmpty() || "/".equals(this.origin.getPath()))) {
            throw new IllegalArgumentException("ROM_API_ORIGIN must be an HTTP(S) origin without a path.");
        }
    }

    public static void main(String[] args) {
        if (args.length == 1 && "--help".equals(args[0])) {
            usage();
            return;
        }
        try {
            run(args);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            System.err.println("Interrupted.");
            System.exit(1);
        } catch (IOException | IllegalArgumentException ex) {
            System.err.println("ROM client: " + ex.getMessage());
            System.exit(1);
        }
    }

    private static void usage() {
        System.out.println("RomClient --submit VELOCITY_M_S REFERENCE_PRESSURE_MPA NEW_OUTPUT_DIRECTORY");
        System.out.println("RomClient --run RUN_ID NEW_OUTPUT_DIRECTORY");
    }

    private static void run(String[] args) throws IOException, InterruptedException {
        boolean submit = args.length == 4 && "--submit".equals(args[0]);
        if (!submit && !(args.length == 3 && "--run".equals(args[0]))) {
            usage();
            throw new IllegalArgumentException("Expected --submit or --run. Use --help for usage.");
        }
        Path destination = Path.of(args[args.length - 1]).toAbsolutePath().normalize();
        if (Files.exists(destination, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("Output directory already exists: " + destination);
        }
        String origin = System.getenv().getOrDefault("ROM_API_ORIGIN", "http://127.0.0.1:8766");
        RomClient client = new RomClient(origin);
        String id;
        String statusPath;
        if (submit) {
            double velocity = finiteNumber(args[1]);
            double pressure = finiteNumber(args[2]);
            String body = "{\"velocity_m_s\":" + velocity + ",\"reference_pressure_mpa\":" + pressure + "}";
            HttpRequest request = client.request(RUNS_PATH, REQUEST_TIMEOUT)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body)).build();
            Map<String, Object> response = Json.readObject(client.jsonResponse(request, 202));
            id = runId(string(response, "id"));
            statusPath = RUNS_PATH + "/" + id;
            requireRoute(string(response, "status_url"), statusPath);
            System.out.println("Submitted run " + id);
        } else {
            id = runId(args[1]);
            statusPath = RUNS_PATH + "/" + id;
        }

        String manifestPath = client.awaitRun(id, statusPath);
        String manifestJson = client.getJson(manifestPath, REQUEST_TIMEOUT);
        Map<String, Object> manifest = Json.readObject(manifestJson);
        Object schemaVersion = manifest.get("schema_version");
        if (!(schemaVersion instanceof BigDecimal) || BigDecimal.ONE.compareTo((BigDecimal) schemaVersion) != 0) {
            throw new IOException("Unsupported manifest schema_version: " + schemaVersion);
        }
        if (!id.equals(string(manifest, "id"))) {
            throw new IOException("Manifest ID does not match the requested run.");
        }
        System.out.printf("Model %s, metrics %s%n", string(manifest, "model_id"), object(manifest, "metrics"));
        client.downloadResults(manifest, manifestJson, destination, statusPath);
        System.out.println("Saved run to " + destination);
    }

    private String awaitRun(String id, String statusPath) throws IOException, InterruptedException {
        long start = System.nanoTime();
        String lastState = "";
        for (;;) {
            long remaining = JOB_TIMEOUT.toNanos() - (System.nanoTime() - start);
            if (remaining <= 0) {
                throw new HttpTimeoutException("Wait exceeded " + JOB_TIMEOUT.toMinutes() + " minutes for run " + id);
            }
            Duration timeout = Duration.ofNanos(Math.min(remaining, REQUEST_TIMEOUT.toNanos()));
            Map<String, Object> status = Json.readObject(getJson(statusPath, timeout));
            if (!id.equals(string(status, "id"))) {
                throw new IOException("Status ID does not match the requested run.");
            }
            String state = string(status, "state");
            if (!lastState.equals(state)) {
                System.out.printf("Run %s %s%n", id, state);
                lastState = state;
            }
            switch (state) {
                case "succeeded":
                    String manifestPath = string(status, "manifest_url");
                    requireRoute(manifestPath, statusPath + "/manifest");
                    return manifestPath;
                case "failed":
                    Map<String, Object> error = object(status, "error");
                    throw new IOException("Run " + id + " failed (" + string(error, "code") + "): "
                            + string(error, "message"));
                case "queued":
                case "running":
                    remaining = JOB_TIMEOUT.toNanos() - (System.nanoTime() - start);
                    TimeUnit.NANOSECONDS.sleep(Math.min(POLL_INTERVAL_NS, remaining));
                    break;
                default:
                    throw new IOException("Unknown run state: " + state);
            }
        }
    }

    private void downloadResults(Map<String, Object> manifest, String manifestJson, Path output, String statusPath)
            throws IOException, InterruptedException {
        Map<String, Object> geometry = object(manifest, "geometry");
        Map<String, Object> files = object(manifest, "files");
        for (String required : GEOMETRY_KEYS) {
            object(geometry, required);
        }
        for (String required : RESULT_KEYS) {
            object(files, required);
        }

        // An existing directory is rejected, including one created while the job was running.
        Files.createDirectories(output.getParent());
        Files.createDirectory(output);
        Set<String> filenames = new HashSet<>();
        Map<String, Path> geometryPaths = downloadGroup(geometry, output, filenames, "/api/v1/geometry/", true);
        Map<String, Path> resultPaths = downloadGroup(files, output, filenames, statusPath + "/files/", false);
        printFieldExamples(resultPaths.get("fluid_pressure"), resultPaths.get("von_mises"),
                geometryPaths.get("integration_point_info"));
        Path temporary = Files.createTempFile(output, "manifest-", ".part");
        try {
            Files.writeString(temporary, manifestJson);
            Files.move(temporary, output.resolve("manifest.json"));
        } catch (IOException | RuntimeException failure) {
            deleteIncomplete(temporary, failure);
            throw failure;
        }
    }

    private Map<String, Path> downloadGroup(Map<String, Object> group, Path output, Set<String> filenames,
            String routePrefix, boolean verifyHash) throws IOException, InterruptedException {
        Map<String, Path> saved = new LinkedHashMap<>();
        for (String key : group.keySet()) {
            Map<String, Object> asset = object(group, key);
            String path = string(asset, "url");
            String name = path.substring(path.lastIndexOf('/') + 1);
            requireRoute(path, routePrefix + name);
            if (!name.matches("[a-zA-Z0-9_][a-zA-Z0-9_.-]*\\.(csv|inp)")
                    || !filenames.add(name.toLowerCase(Locale.ROOT))) {
                throw new IOException("Unsafe or duplicate asset filename: " + name);
            }
            HttpRequest request = request(path, DOWNLOAD_TIMEOUT).GET().build();
            Path temporary = Files.createTempFile(output, "download-", ".part");
            Path file = output.resolve(name);
            try {
                HttpResponse<Path> response = send(request, info -> info.statusCode() == 200
                        ? HttpResponse.BodySubscribers.ofFile(temporary, StandardOpenOption.WRITE,
                                StandardOpenOption.TRUNCATE_EXISTING)
                        : HttpResponse.BodySubscribers.replacing(temporary));
                if (response.statusCode() != 200) {
                    throw new IOException("HTTP " + response.statusCode() + " for " + path);
                }
                if (verifyHash && !sha256(temporary).equalsIgnoreCase(string(asset, "sha256"))) {
                    throw new IOException("SHA-256 mismatch for " + name);
                }
                Files.move(temporary, file);
            } catch (IOException | InterruptedException | RuntimeException failure) {
                deleteIncomplete(temporary, failure);
                throw failure;
            }
            saved.put(key, file);
        }
        return saved;
    }

    private static void deleteIncomplete(Path temporary, Exception failure) {
        try {
            Files.deleteIfExists(temporary);
        } catch (IOException | RuntimeException cleanupFailure) {
            failure.addSuppressed(cleanupFailure);
        }
    }

    private static void requireRoute(String path, String expected) throws IOException {
        if (!expected.equals(path)) {
            throw new IOException("Unexpected ROM API URL: " + path);
        }
    }

    private static void printFieldExamples(Path fluidPressure, Path vonMises, Path pointInfo) throws IOException {
        String[] pressure = findRow(fluidPressure, "cell_id,pressure", row -> "1".equals(row[0]));
        System.out.printf("Fluid cell_id=%s pressure=%s Pa%n", pressure[0], finiteNumber(pressure[1]));

        String[] stress = findRow(vonMises, "element_id,integration_point_id,von_mises_MPa", row -> true);
        String[] point = findRow(pointInfo, "element_id,integration_point_id,X_mm,Y_mm,Z_mm",
                row -> stress[0].equals(row[0]) && stress[1].equals(row[1]));
        System.out.printf("Element %s integration point %s at (%s, %s, %s) mm: Von Mises %s MPa%n",
                point[0], point[1], finiteNumber(point[2]), finiteNumber(point[3]), finiteNumber(point[4]),
                finiteNumber(stress[2]));
    }

    // These fixed numeric tables have a header and unquoted, comma-separated values.
    private static String[] findRow(Path file, String header, Predicate<String[]> matches) throws IOException {
        int columns = header.split(",").length;
        try (BufferedReader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            if (!header.equals(reader.readLine())) {
                throw new IOException("Unexpected CSV header in " + file.getFileName());
            }
            for (String line; (line = reader.readLine()) != null;) {
                String[] fields = line.split(",", -1);
                if (fields.length != columns) {
                    throw new IOException("Unexpected CSV column count in " + file.getFileName());
                }
                if (matches.test(fields)) {
                    return fields;
                }
            }
        }
        throw new IOException("No matching row in " + file.getFileName());
    }

    private HttpRequest.Builder request(String path, Duration timeout) throws IOException {
        if (!path.matches("/api/v1/[a-zA-Z0-9_./-]+")) {
            throw new IOException("Expected a root-relative ROM API URL: " + path);
        }
        URI uri = URI.create(path);
        if (!uri.equals(uri.normalize())) {
            throw new IOException("Invalid ROM API URL path: " + path);
        }
        return HttpRequest.newBuilder(origin.resolve(uri)).timeout(timeout);
    }

    private String getJson(String path, Duration timeout) throws IOException, InterruptedException {
        return jsonResponse(request(path, timeout).GET().build(), 200);
    }

    private String jsonResponse(HttpRequest request, int expectedStatus) throws IOException, InterruptedException {
        HttpResponse<String> response = send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (response.statusCode() != expectedStatus) {
            String body = response.body().strip();
            throw new IOException("HTTP " + response.statusCode() + " for " + request.uri().getPath()
                    + (body.isEmpty() ? "" : ": " + body.substring(0, Math.min(body.length(), 500))));
        }
        return response.body();
    }

    private <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> handler)
            throws IOException, InterruptedException {
        CompletableFuture<HttpResponse<T>> pending = http.sendAsync(request, handler);
        try {
            return pending.get(request.timeout().orElse(REQUEST_TIMEOUT).toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException ex) {
            pending.cancel(true);
            throw new HttpTimeoutException("HTTP request timed out for " + request.uri());
        } catch (InterruptedException ex) {
            pending.cancel(true);
            throw ex;
        } catch (ExecutionException ex) {
            Throwable cause = ex.getCause();
            throw new IOException("HTTP request failed for " + request.uri() + " (" + cause + ")", cause);
        }
    }

    private static String runId(String id) {
        if (!id.matches("[a-zA-Z0-9_-]{1,128}")) {
            throw new IllegalArgumentException("Invalid run ID: " + id);
        }
        return id;
    }

    private static double finiteNumber(String input) {
        double value = Double.parseDouble(input);
        if (!Double.isFinite(value)) {
            throw new IllegalArgumentException("Expected a finite number: " + input);
        }
        return value;
    }

    private static String sha256(Path file) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
        try (InputStream input = Files.newInputStream(file)) {
            byte[] buffer = new byte[65536];
            for (int count; (count = input.read(buffer)) != -1;) {
                digest.update(buffer, 0, count);
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : digest.digest()) {
            hex.append(Character.forDigit((value & 0xF0) >>> 4, 16));
            hex.append(Character.forDigit(value & 0x0F, 16));
        }
        return hex.toString();
    }

    private static String string(Map<String, Object> object, String key) throws IOException {
        Object value = object.get(key);
        if (!(value instanceof String) || ((String) value).isEmpty()) {
            throw new IOException("Expected a nonempty JSON string for " + key);
        }
        return (String) value;
    }

    private static Map<String, Object> object(Map<String, Object> parent, String key) throws IOException {
        return Json.asObject(parent.get(key), key);
    }

    // Keep this sample runnable using a plain JDK at the cost of a small JSON reader.
    private static final class Json {
        private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private final String source;
        private int at;

        private Json(String source) {
            this.source = source;
        }

        static Map<String, Object> readObject(String source) throws IOException {
            Json parser = new Json(source);
            Object value = parser.readValue(0);
            parser.skipSpace();
            if (parser.at != source.length()) {
                throw parser.invalid();
            }
            return asObject(value, "response");
        }

        // The parser creates all maps, so their keys are always strings.
        @SuppressWarnings("unchecked")
        static Map<String, Object> asObject(Object value, String key) throws IOException {
            if (!(value instanceof Map)) {
                throw new IOException("Expected a JSON object for " + key);
            }
            return (Map<String, Object>) value;
        }

        private Object readValue(int depth) throws IOException {
            skipSpace();
            if (depth > 64 || at == source.length()) {
                throw invalid();
            }
            switch (source.charAt(at)) {
                case '{': return readObjectValue(depth + 1);
                case '[': return readArray(depth + 1);
                case '"': return readString();
                case 't': readLiteral("true"); return true;
                case 'f': readLiteral("false"); return false;
                case 'n': readLiteral("null"); return null;
                default:
                    Matcher matcher = NUMBER.matcher(source).region(at, source.length());
                    if (!matcher.lookingAt()) {
                        throw invalid();
                    }
                    at = matcher.end();
                    try {
                        return new BigDecimal(matcher.group());
                    } catch (NumberFormatException ex) {
                        throw invalid();
                    }
            }
        }

        private Map<String, Object> readObjectValue(int depth) throws IOException {
            at++;
            Map<String, Object> values = new LinkedHashMap<>();
            if (!take('}')) {
                do {
                    String key = readString();
                    require(':');
                    if (values.containsKey(key)) {
                        throw invalid();
                    }
                    values.put(key, readValue(depth));
                } while (take(','));
                require('}');
            }
            return values;
        }

        private List<Object> readArray(int depth) throws IOException {
            at++;
            List<Object> values = new ArrayList<>();
            if (!take(']')) {
                do {
                    values.add(readValue(depth));
                } while (take(','));
                require(']');
            }
            return values;
        }

        private String readString() throws IOException {
            require('"');
            StringBuilder result = new StringBuilder();
            while (at < source.length()) {
                char c = source.charAt(at++);
                if (c == '"') {
                    return result.toString();
                }
                if (c < 0x20) {
                    throw invalid();
                }
                result.append(c == '\\' ? readEscape() : c);
            }
            throw invalid();
        }

        private char readEscape() throws IOException {
            if (at == source.length()) {
                throw invalid();
            }
            char escaped = source.charAt(at++);
            switch (escaped) {
                case '"': case '\\': case '/': return escaped;
                case 'b': return '\b';
                case 'f': return '\f';
                case 'n': return '\n';
                case 'r': return '\r';
                case 't': return '\t';
                case 'u':
                    if (source.length() - at >= 4) {
                        String hex = source.substring(at, at + 4);
                        if (hex.matches("[0-9a-fA-F]{4}")) {
                            at += 4;
                            return (char) Integer.parseInt(hex, 16);
                        }
                    }
                    break;
                default: break;
            }
            throw invalid();
        }

        private void readLiteral(String literal) throws IOException {
            if (!source.startsWith(literal, at)) {
                throw invalid();
            }
            at += literal.length();
        }

        private boolean take(char token) {
            skipSpace();
            if (at < source.length() && source.charAt(at) == token) {
                at++;
                return true;
            }
            return false;
        }

        private void require(char token) throws IOException {
            if (!take(token)) {
                throw invalid();
            }
        }

        private void skipSpace() {
            while (at < source.length() && " \t\r\n".indexOf(source.charAt(at)) >= 0) {
                at++;
            }
        }

        private IOException invalid() {
            return new IOException("Invalid JSON response at character " + at);
        }
    }
}
