#pragma once

#include <array>
#include <cstddef>
#include <filesystem>
#include <iosfwd>
#include <string>
#include <vector>

namespace pipe_demo {

using Vec3 = std::array<double, 3>;
using Triangle = std::array<std::size_t, 3>;

struct Surface {
    std::vector<Vec3> points;
    std::vector<double> angles;
    std::vector<double> values;
    std::vector<Triangle> triangles;
    std::string field;
};

struct Dataset {
    std::string pipeId;
    std::string caseId;
    std::string source;
    std::size_t stations = 0;
    std::size_t ring = 0;
    double innerRadius = 0;
    double outerRadius = 0;
    std::vector<Vec3> centers;
    std::vector<double> distances;
    Surface inner;
    Surface outer;
};

Dataset LoadDataset(const std::filesystem::path& directory);
void PrintSummary(const Dataset& dataset, std::ostream& output);

} // namespace pipe_demo
