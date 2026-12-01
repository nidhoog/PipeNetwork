#include "Dataset.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <initializer_list>
#include <limits>
#include <ostream>
#include <set>
#include <stdexcept>
#include <string_view>
#include <system_error>
#include <unordered_map>
#include <utility>

namespace pipe_demo {
namespace {

[[noreturn]] void Fail(const std::filesystem::path& file, std::size_t line,
                       const std::string& field, const std::string& message) {
    throw std::runtime_error(file.u8string() + ":" + std::to_string(line) +
                             " [" + field + "]: " + message);
}

struct Row {
    std::size_t line = 1;
    std::vector<std::string> cells;
};

// Parse records rather than splitting on commas: quoted commas, escaped quotes,
// and newlines inside quoted fields must not change the number of columns.
class CsvReader {
public:
    explicit CsvReader(const std::filesystem::path& file) : file_(file), input_(file, std::ios::binary) {
        if (!input_) {
            Fail(file_, 1, "CSV", "cannot open file");
        }
        char prefix[3]{};
        input_.read(prefix, 3);
        const bool bom = input_.gcount() == 3 &&
                         static_cast<unsigned char>(prefix[0]) == 0xef &&
                         static_cast<unsigned char>(prefix[1]) == 0xbb &&
                         static_cast<unsigned char>(prefix[2]) == 0xbf;
        input_.clear();
        if (!bom) {
            input_.seekg(0);
        }
    }

    bool Read(Row& row) {
        enum class State { Start, Plain, Quoted, AfterQuote };
        State state = State::Start;
        std::string cell;
        bool started = false;
        row = Row{line_, {}};
        for (;;) {
            const int next = input_.get();
            if (next == std::char_traits<char>::eof()) {
                if (input_.bad()) {
                    Fail(file_, line_, "CSV", "file read failed");
                }
                if (state == State::Quoted) {
                    Fail(file_, row.line, "CSV", "unterminated quoted field");
                }
                if (!started) {
                    return false;
                }
                row.cells.push_back(std::move(cell));
                return true;
            }
            started = true;
            char ch = static_cast<char>(next);
            if (ch == '\0') {
                Fail(file_, line_, "CSV", "NUL byte is not valid CSV text");
            }
            if (ch == '\r') {
                if (input_.peek() == '\n') {
                    input_.get();
                }
                ch = '\n';
            }
            if (ch == '\n') {
                ++line_;
                if (state == State::Quoted) {
                    cell.push_back(ch);
                    continue;
                }
                row.cells.push_back(std::move(cell));
                return true;
            }
            if (state == State::Quoted) {
                if (ch == '"') {
                    state = State::AfterQuote;
                } else {
                    cell.push_back(ch);
                }
            } else if (ch == ',') {
                row.cells.push_back(std::move(cell));
                cell.clear();
                state = State::Start;
            } else if (ch == '"') {
                if (state == State::Start) {
                    state = State::Quoted;
                } else if (state == State::AfterQuote) {
                    cell.push_back('"');
                    state = State::Quoted;
                } else {
                    Fail(file_, line_, "CSV", "quote inside an unquoted field");
                }
            } else {
                if (state == State::AfterQuote) {
                    Fail(file_, line_, "CSV", "unexpected text after closing quote");
                }
                cell.push_back(ch);
                state = State::Plain;
            }
        }
    }

private:
    std::filesystem::path file_;
    std::ifstream input_;
    std::size_t line_ = 1;
};

struct Table {
    std::filesystem::path file;
    std::unordered_map<std::string, std::size_t> columns;
    std::vector<Row> rows;

    const std::string& Get(const Row& row, const std::string& field) const {
        return row.cells[columns.at(field)];
    }

    [[noreturn]] void Error(const Row& row, const std::string& field,
                            const std::string& message) const {
        Fail(file, row.line, field, message);
    }
};

Table ReadTable(const std::filesystem::path& file,
                std::initializer_list<const char*> required) {
    CsvReader reader(file);
    Table table{file, {}, {}};
    Row header;
    if (!reader.Read(header)) {
        Fail(file, 1, "CSV", "missing header");
    }
    for (std::size_t index = 0; index < header.cells.size(); ++index) {
        const std::string& field = header.cells[index];
        if (field.empty() || !table.columns.emplace(field, index).second) {
            Fail(file, header.line, "header", "empty or duplicate column name: " + field);
        }
    }
    for (const char* field : required) {
        if (table.columns.find(field) == table.columns.end()) {
            Fail(file, header.line, field, "missing required column");
        }
    }
    Row row;
    while (reader.Read(row)) {
        if (row.cells.size() != header.cells.size()) {
            table.Error(row, "CSV", "expected " + std::to_string(header.cells.size()) +
                                      " columns, found " + std::to_string(row.cells.size()));
        }
        for (const char* field : required) {
            if (table.Get(row, field).empty()) {
                table.Error(row, field, "missing value");
            }
        }
        table.rows.push_back(std::move(row));
    }
    if (table.rows.empty()) {
        Fail(file, 2, "CSV", "no data rows");
    }
    return table;
}

std::size_t Index(const Table& table, const Row& row, const std::string& field) {
    const std::string& text = table.Get(row, field);
    std::size_t value = 0;
    const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value);
    if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size()) {
        table.Error(row, field, "expected a nonnegative integer in range");
    }
    return value;
}

double Number(const Table& table, const Row& row, const std::string& field) {
    const std::string& text = table.Get(row, field);
    double value = 0;
    const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value,
                                        std::chars_format::general);
    if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size() || !std::isfinite(value)) {
        table.Error(row, field, "expected a finite decimal number with no trailing text");
    }
    return value;
}

Vec3 Position(const Table& table, const Row& row) {
    return {Number(table, row, "x_m"), Number(table, row, "y_m"), Number(table, row, "z_m")};
}

std::size_t Product(std::size_t a, std::size_t b, const Table& table,
                     const Row& row, const std::string& field) {
    if (b != 0 && a > std::numeric_limits<std::size_t>::max() / b) {
        table.Error(row, field, "declared dimensions overflow the supported index range");
    }
    return a * b;
}

Surface ReadSurface(const std::filesystem::path& directory, const std::string& region,
                     const std::string& field, double radius, const Dataset& dataset,
                     std::size_t expectedPoints) {
    const Table table = ReadTable(directory / (region + "_points.csv"),
                                  {"point_id", "station_id", "theta_deg", "x_m", "y_m", "z_m", field.c_str()});
    if (table.rows.size() != expectedPoints) {
        Fail(table.file, 1, "point_id", "point count does not match stations * ring_samples");
    }
    Surface surface;
    surface.field = field;
    surface.points.resize(table.rows.size());
    surface.angles.resize(table.rows.size());
    surface.values.resize(table.rows.size());
    std::vector<bool> seen(table.rows.size(), false);
    for (const Row& row : table.rows) {
        const auto id = Index(table, row, "point_id");
        if (id >= seen.size() || seen[id]) {
            table.Error(row, "point_id", "IDs must be unique and contiguous from 0");
        }
        seen[id] = true;
        const auto station = Index(table, row, "station_id");
        if (station != id / dataset.ring) {
            table.Error(row, "station_id", "expected point_id / ring_samples (station-major ordering)");
        }
        const double angle = Number(table, row, "theta_deg");
        const double expectedAngle = static_cast<double>(id % dataset.ring) * 360.0 /
                                     static_cast<double>(dataset.ring);
        if (std::abs(angle - expectedAngle) > 1e-5) {
            table.Error(row, "theta_deg", "expected a uniform ring angle at this point_id");
        }
        const Vec3 point = Position(table, row);
        const Vec3& center = dataset.centers[station];
        const double distance = std::hypot(point[0] - center[0], point[1] - center[1], point[2] - center[2]);
        if (!std::isfinite(distance) || std::abs(distance - radius) > 1e-5) {
            table.Error(row, "x_m/y_m/z_m", "distance to station center differs from declared radius");
        }
        surface.points[id] = point;
        surface.angles[id] = angle;
        surface.values[id] = Number(table, row, field);
    }
    return surface;
}

void ReadTriangles(const std::filesystem::path& directory, Dataset& dataset,
                    std::size_t expectedTriangles) {
    const Table table = ReadTable(directory / "triangles.csv", {"region", "cell_id", "p0", "p1", "p2"});
    // Count real records before allocating arrays from metadata dimensions.
    std::size_t innerCount = 0;
    std::size_t outerCount = 0;
    for (const Row& row : table.rows) {
        const auto& region = table.Get(row, "region");
        if (region == "inner") {
            ++innerCount;
        } else if (region == "outer") {
            ++outerCount;
        } else {
            table.Error(row, "region", "expected inner or outer");
        }
    }
    if (innerCount != expectedTriangles || outerCount != expectedTriangles) {
        Fail(table.file, 1, "cell_id", "each region needs 2 * (stations - 1) * ring_samples triangles");
    }
    dataset.inner.triangles.resize(innerCount);
    dataset.outer.triangles.resize(outerCount);
    std::vector<bool> innerSeen(innerCount, false);
    std::vector<bool> outerSeen(outerCount, false);
    std::set<Triangle> innerFaces;
    std::set<Triangle> outerFaces;
    for (const Row& row : table.rows) {
        const bool inner = table.Get(row, "region") == "inner";
        Surface& surface = inner ? dataset.inner : dataset.outer;
        std::vector<bool>& seen = inner ? innerSeen : outerSeen;
        const auto id = Index(table, row, "cell_id");
        if (id >= seen.size() || seen[id]) {
            table.Error(row, "cell_id", "IDs must be unique and contiguous from 0 within each region");
        }
        seen[id] = true;
        const Triangle triangle{Index(table, row, "p0"), Index(table, row, "p1"), Index(table, row, "p2")};
        for (std::size_t corner = 0; corner < triangle.size(); ++corner) {
            if (triangle[corner] >= surface.points.size()) {
                table.Error(row, "p" + std::to_string(corner), "point index outside this region");
            }
        }
        if (triangle[0] == triangle[1] || triangle[1] == triangle[2] || triangle[0] == triangle[2]) {
            table.Error(row, "p0/p1/p2", "triangle must reference three distinct points");
        }
        Triangle face = triangle;
        std::sort(face.begin(), face.end());
        auto& faces = inner ? innerFaces : outerFaces;
        if (!faces.insert(face).second) {
            table.Error(row, "p0/p1/p2", "duplicate triangle vertices within this region (regardless of winding)");
        }
        const Vec3& a = surface.points[triangle[0]];
        const Vec3& b = surface.points[triangle[1]];
        const Vec3& c = surface.points[triangle[2]];
        Vec3 ab{};
        Vec3 ac{};
        for (std::size_t axis = 0; axis < 3; ++axis) {
            ab[axis] = b[axis] - a[axis];
            ac[axis] = c[axis] - a[axis];
        }
        const Vec3 cross{ab[1] * ac[2] - ab[2] * ac[1],
                         ab[2] * ac[0] - ab[0] * ac[2],
                         ab[0] * ac[1] - ab[1] * ac[0]};
        const double areaTwice = std::hypot(cross[0], cross[1], cross[2]);
        if (!std::isfinite(areaTwice) || areaTwice < 1e-10) {
            table.Error(row, "p0/p1/p2", "degenerate triangle or geometry exceeds finite numeric range");
        }
        surface.triangles[id] = triangle;
    }
}

} // namespace

Dataset LoadDataset(const std::filesystem::path& directory) {
    const Table metadata = ReadTable(directory / "metadata.csv",
        {"pipe_id", "case_id", "source", "regime", "length_unit", "pressure_unit", "stress_unit",
         "inner_radius_m", "outer_radius_m", "stations", "ring_samples"});
    if (metadata.rows.size() != 1) {
        Fail(metadata.file, 1, "CSV", "expected exactly one pipe/case record");
    }
    const Row& record = metadata.rows.front();
    for (const auto& unit : {std::pair<const char*, const char*>{"length_unit", "m"},
                             {"pressure_unit", "kPa"}, {"stress_unit", "MPa"}}) {
        if (metadata.Get(record, unit.first) != unit.second) {
            metadata.Error(record, unit.first, std::string("expected unit ") + unit.second);
        }
    }
    if (metadata.Get(record, "regime") != "steady") {
        metadata.Error(record, "regime", "expected one steady load case");
    }
    Dataset dataset;
    dataset.pipeId = metadata.Get(record, "pipe_id");
    dataset.caseId = metadata.Get(record, "case_id");
    dataset.source = metadata.Get(record, "source");
    dataset.stations = Index(metadata, record, "stations");
    dataset.ring = Index(metadata, record, "ring_samples");
    dataset.innerRadius = Number(metadata, record, "inner_radius_m");
    dataset.outerRadius = Number(metadata, record, "outer_radius_m");
    if (dataset.stations < 2) {
        metadata.Error(record, "stations", "need at least two stations");
    }
    if (dataset.ring < 8) {
        metadata.Error(record, "ring_samples", "need at least eight samples per ring");
    }
    if (!(dataset.innerRadius > 0 && dataset.innerRadius < dataset.outerRadius)) {
        metadata.Error(record, "inner_radius_m/outer_radius_m", "require 0 < inner radius < outer radius");
    }
    const auto pointCount = Product(dataset.stations, dataset.ring, metadata, record, "stations/ring_samples");
    const auto stripCount = Product(dataset.stations - 1, dataset.ring, metadata, record, "stations/ring_samples");
    const auto triangleCount = Product(stripCount, 2, metadata, record, "stations/ring_samples");
    const Table centerline = ReadTable(directory / "centerline.csv", {"station_id", "s_m", "x_m", "y_m", "z_m"});
    if (centerline.rows.size() != dataset.stations) {
        Fail(centerline.file, 1, "station_id", "station count differs from metadata");
    }
    dataset.centers.resize(centerline.rows.size());
    dataset.distances.resize(centerline.rows.size());
    std::vector<bool> seen(centerline.rows.size(), false);
    std::vector<std::size_t> lines(centerline.rows.size());
    for (const Row& row : centerline.rows) {
        const auto id = Index(centerline, row, "station_id");
        if (id >= seen.size() || seen[id]) {
            centerline.Error(row, "station_id", "IDs must be unique and contiguous from 0");
        }
        seen[id] = true;
        dataset.centers[id] = Position(centerline, row);
        dataset.distances[id] = Number(centerline, row, "s_m");
        lines[id] = row.line;
    }
    if (std::abs(dataset.distances.front()) > 1e-7) {
        Fail(centerline.file, lines.front(), "s_m", "arc length must start at 0");
    }
    for (std::size_t station = 1; station < dataset.distances.size(); ++station) {
        if (dataset.distances[station] <= dataset.distances[station - 1]) {
            Fail(centerline.file, lines[station], "s_m", "arc length must strictly increase with station_id");
        }
    }
    dataset.inner = ReadSurface(directory, "inner", "pressure_kPa", dataset.innerRadius, dataset, pointCount);
    dataset.outer = ReadSurface(directory, "outer", "stress_MPa", dataset.outerRadius, dataset, pointCount);
    ReadTriangles(directory, dataset, triangleCount);
    return dataset;
}

void PrintSummary(const Dataset& dataset, std::ostream& output) {
    const auto pressure = std::minmax_element(dataset.inner.values.begin(), dataset.inner.values.end());
    const auto stress = std::minmax_element(dataset.outer.values.begin(), dataset.outer.values.end());
    if (dataset.distances.empty() || dataset.inner.values.empty() || dataset.outer.values.empty()) {
        throw std::runtime_error("Cannot summarize an empty dataset");
    }
    const auto previousPrecision = output.precision();
    const auto previousFlags = output.flags();
    output << std::setprecision(12) << std::defaultfloat
           << "Pipe: " << dataset.pipeId << "  Case: " << dataset.caseId
           << "  Source: " << dataset.source << "  Regime: steady\n"
           << "Stations: " << dataset.stations << "  Ring samples: " << dataset.ring
           << "  Length: " << dataset.distances.back() << " m\n"
           << "Radii: inner " << dataset.innerRadius << " m, outer " << dataset.outerRadius << " m\n"
           << "Inner surface: " << dataset.inner.points.size() << " points, "
           << dataset.inner.triangles.size() << " triangles\n"
           << "Outer surface: " << dataset.outer.points.size() << " points, "
           << dataset.outer.triangles.size() << " triangles\n"
           << "pressure_kPa: " << *pressure.first << " .. " << *pressure.second << " kPa\n"
           << "stress_MPa: " << *stress.first << " .. " << *stress.second << " MPa\n";
    output.precision(previousPrecision);
    output.flags(previousFlags);
}

} // namespace pipe_demo
