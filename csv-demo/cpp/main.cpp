#include "Dataset.h"

#include <vtkActor.h>
#include <vtkCallbackCommand.h>
#include <vtkCamera.h>
#include <vtkCellArray.h>
#include <vtkColorTransferFunction.h>
#include <vtkCommand.h>
#include <vtkDoubleArray.h>
#include <vtkErrorCode.h>
#include <vtkImageData.h>
#include <vtkInteractorStyleTrackballCamera.h>
#include <vtkNew.h>
#include <vtkObjectFactory.h>
#include <vtkPNGWriter.h>
#include <vtkPointData.h>
#include <vtkPoints.h>
#include <vtkPolyData.h>
#include <vtkPolyDataMapper.h>
#include <vtkPolyDataNormals.h>
#include <vtkProperty.h>
#include <vtkRenderWindow.h>
#include <vtkRenderWindowInteractor.h>
#include <vtkRenderer.h>
#include <vtkScalarBarActor.h>
#include <vtkSmartPointer.h>
#include <vtkTextActor.h>
#include <vtkTextProperty.h>
#include <vtkWindowToImageFilter.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace pipe_demo {
namespace fs = std::filesystem;

namespace {

constexpr double Pi = 3.14159265358979323846;

struct Options {
    fs::path data;
    fs::path screenshot;
    std::string view = "stress";
    bool validateOnly = false;
    bool renderOnly = false;
    bool help = false;
};

void PrintHelp() {
    std::cout
        << "CSV pipe field viewer (C++17 / VTK)\n"
        << "Usage: csv-pipe-viewer [options]\n\n"
        << "  --data DIR          CSV directory (default: data beside the executable)\n"
        << "  --view stress|pressure  Initial field (default: stress)\n"
        << "  --validate-only     Validate and print summary; no render initialization\n"
        << "  --screenshot FILE   Save first view as PNG, then remain interactive\n"
        << "  --render-only       Save first view and exit; requires --screenshot\n"
        << "  --help              Show this help\n\n"
        << "Click tabs or press 1/2: field; R: reset camera; S: save PNG; Q/Esc: quit.\n"
        << "Mouse: standard VTK rotate, pan and zoom.\n"
        << "S saves screenshots/stress.png or pressure.png beside the executable.\n"
        << "Data is synthetic and steady; no physical solver is included.\n";
}

Options ParseOptions(const std::vector<std::string>& arguments, const fs::path& executableDirectory) {
    Options options;
    options.data = executableDirectory / "data";
    for (std::size_t i = 0; i < arguments.size(); ++i) {
        const std::string& argument = arguments[i];
        if (argument == "--help") {
            options.help = true;
        } else if (argument == "--validate-only") {
            options.validateOnly = true;
        } else if (argument == "--render-only") {
            options.renderOnly = true;
        } else if (argument == "--data" || argument == "--view" || argument == "--screenshot") {
            if (i + 1 >= arguments.size() || arguments[i + 1].empty() ||
                arguments[i + 1].rfind("--", 0) == 0) {
                throw std::runtime_error("Missing value for " + argument);
            }
            const std::string& value = arguments[++i];
            if (argument == "--data") {
                options.data = fs::u8path(value);
            } else if (argument == "--screenshot") {
                options.screenshot = fs::u8path(value);
            } else {
                if (value != "stress" && value != "pressure") {
                    throw std::runtime_error("--view must be stress or pressure");
                }
                options.view = value;
            }
        } else {
            throw std::runtime_error("Unknown argument: " + argument);
        }
    }
    if (options.renderOnly && options.screenshot.empty()) {
        throw std::runtime_error("--render-only requires --screenshot FILE");
    }
    if (options.validateOnly && (!options.screenshot.empty() || options.renderOnly)) {
        throw std::runtime_error("--validate-only cannot be combined with screenshot/render options");
    }
    return options;
}

double TriangleAngle(const Surface& surface, const Triangle& triangle) {
    double x = 0;
    double y = 0;
    for (const auto point : triangle) {
        const double radians = surface.angles[point] * Pi / 180;
        x += std::cos(radians);
        y += std::sin(radians);
    }
    const double angle = std::atan2(y, x) * 180 / Pi;
    return angle < 0 ? angle + 360 : angle;
}

std::pair<double, double> ValueRange(const Surface& surface) {
    const auto limits = std::minmax_element(surface.values.begin(), surface.values.end());
    return {*limits.first, *limits.second};
}

vtkSmartPointer<vtkActor> MakeSurfaceActor(const Surface& surface, bool cutaway) {
    vtkNew<vtkPoints> points;
    points->SetDataTypeToDouble();
    vtkNew<vtkDoubleArray> values;
    values->SetName(surface.field.c_str());
    for (std::size_t i = 0; i < surface.points.size(); ++i) {
        points->InsertNextPoint(surface.points[i].data());
        values->InsertNextValue(surface.values[i]);
    }
    vtkNew<vtkCellArray> cells;
    for (const auto& triangle : surface.triangles) {
        const double angle = TriangleAngle(surface, triangle);
        if (cutaway && (angle < 60 || angle > 300)) {
            continue;
        }
        const vtkIdType indices[] = {static_cast<vtkIdType>(triangle[0]),
            static_cast<vtkIdType>(triangle[1]), static_cast<vtkIdType>(triangle[2])};
        cells->InsertNextCell(3, indices);
    }
    vtkNew<vtkPolyData> poly;
    poly->SetPoints(points);
    poly->SetPolys(cells);
    poly->GetPointData()->SetScalars(values);
    vtkNew<vtkPolyDataNormals> normals;
    normals->SetInputData(poly);
    normals->SplittingOff();
    normals->ConsistencyOn();
    normals->AutoOrientNormalsOff();

    auto [lower, upper] = ValueRange(surface);
    if (lower == upper) {
        const double padding = std::max(1.0, std::abs(lower) * 1e-6);
        lower -= padding;
        upper += padding;
    }
    const double span = upper - lower;
    if (!std::isfinite(lower) || !std::isfinite(upper) || !std::isfinite(span) || span <= 0) {
        throw std::runtime_error(surface.field + ": value range cannot be represented by the VTK lookup table");
    }
    vtkNew<vtkColorTransferFunction> lookup;
    const std::array<std::array<double, 3>, 5> colors{{
        {{0.12, 0.28, 0.80}}, {{0.07, 0.73, 0.83}}, {{0.23, 0.82, 0.48}},
        {{0.99, 0.80, 0.18}}, {{0.92, 0.18, 0.15}}}};
    double previous = lower;
    for (std::size_t i = 0; i < colors.size(); ++i) {
        const auto& color = colors[i];
        const double value = i + 1 == colors.size() ? upper : lower + static_cast<double>(i) / 4 * span;
        if (!std::isfinite(value) || (i > 0 && value <= previous)) {
            throw std::runtime_error(surface.field + ": value range is too narrow for five lookup colors");
        }
        lookup->AddRGBPoint(value, color[0], color[1], color[2]);
        previous = value;
    }
    vtkNew<vtkPolyDataMapper> mapper;
    mapper->SetInputConnection(normals->GetOutputPort());
    mapper->SetScalarModeToUsePointData();
    mapper->SetColorModeToMapScalars();
    mapper->SetLookupTable(lookup);
    mapper->SetScalarRange(lower, upper);
    mapper->UseLookupTableScalarRangeOn();
    auto actor = vtkSmartPointer<vtkActor>::New();
    actor->SetMapper(mapper);
    actor->GetProperty()->SetInterpolationToPhong();
    actor->GetProperty()->SetAmbient(0.23);
    actor->GetProperty()->SetDiffuse(0.78);
    actor->GetProperty()->SetSpecular(0.25);
    actor->GetProperty()->SetSpecularPower(35);
    return actor;
}

vtkSmartPointer<vtkActor> MakeRimActor(const Dataset& dataset, bool cutaway) {
    vtkNew<vtkPoints> points;
    points->SetDataTypeToDouble();
    vtkNew<vtkCellArray> cells;
    const auto quad = [&](const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d) {
        const vtkIdType indices[] = {points->InsertNextPoint(a.data()), points->InsertNextPoint(b.data()),
            points->InsertNextPoint(c.data()), points->InsertNextPoint(d.data())};
        cells->InsertNextCell(4, indices);
    };
    const auto& inner = dataset.inner.points;
    const auto& outer = dataset.outer.points;
    for (const std::size_t station : {std::size_t{0}, dataset.stations - 1}) {
        for (std::size_t j = 0; j < dataset.ring; ++j) {
            const double angle = (static_cast<double>(j) + 0.5) * 360 / dataset.ring;
            if (cutaway && (angle < 60 || angle > 300)) {
                continue;
            }
            const std::size_t a = station * dataset.ring + j;
            const std::size_t b = station * dataset.ring + (j + 1) % dataset.ring;
            quad(inner[a], outer[a], outer[b], inner[b]);
        }
    }
    if (cutaway) {
        const std::array<std::size_t, 2> edges{{
            static_cast<std::size_t>(std::llround(dataset.ring / 6.0)),
            static_cast<std::size_t>(std::llround(dataset.ring * 5.0 / 6))}};
        for (const auto j : edges) {
            for (std::size_t station = 0; station + 1 < dataset.stations; ++station) {
                const std::size_t a = station * dataset.ring + j;
                const std::size_t b = (station + 1) * dataset.ring + j;
                quad(inner[a], inner[b], outer[b], outer[a]);
            }
        }
    }
    vtkNew<vtkPolyData> poly;
    poly->SetPoints(points);
    poly->SetPolys(cells);
    vtkNew<vtkPolyDataMapper> mapper;
    mapper->SetInputData(poly);
    mapper->ScalarVisibilityOff();
    auto actor = vtkSmartPointer<vtkActor>::New();
    actor->SetMapper(mapper);
    actor->GetProperty()->SetColor(0.48, 0.59, 0.65);
    actor->GetProperty()->SetAmbient(0.5);
    return actor;
}

void CollectError(vtkObject*, unsigned long, void* clientData, void* callData) {
    auto& message = *static_cast<std::string*>(clientData);
    if (!message.empty()) {
        message += '\n';
    }
    message += callData ? static_cast<const char*>(callData) : "VTK reported an error";
}

bool IsCustomKey(const std::string& key) {
    return key == "1" || key == "2" || key == "r" || key == "s" || key == "q" || key == "escape";
}

std::string KeySymbol(vtkRenderWindowInteractor* interactor) {
    const char* symbol = interactor ? interactor->GetKeySym() : nullptr;
    std::string key = symbol ? symbol : "";
    std::transform(key.begin(), key.end(), key.begin(), [](unsigned char character) {
        return static_cast<char>(std::tolower(character));
    });
    return key;
}

} // namespace

class PipeViewer;

class PipeInteractorStyle : public vtkInteractorStyleTrackballCamera {
public:
    static PipeInteractorStyle* New();
    vtkTypeMacro(PipeInteractorStyle, vtkInteractorStyleTrackballCamera);
    void SetViewer(PipeViewer* viewer) { viewer_ = viewer; }
    void OnLeftButtonDown() override;
    void OnKeyPress() override;
    void OnChar() override;

private:
    PipeViewer* viewer_ = nullptr; // Viewer removes this link before destroying its VTK members.
};

vtkStandardNewMacro(PipeInteractorStyle);

class PipeViewer {
public:
    PipeViewer(const Dataset& dataset, fs::path executableDirectory, const std::string& mode)
        : dataset_(dataset), executableDirectory_(std::move(executableDirectory)) {
        renderer_->SetBackground(0.025, 0.045, 0.075);
        renderer_->SetBackground2(0.10, 0.16, 0.22);
        renderer_->GradientBackgroundOn();
        window_->AddRenderer(renderer_);
        window_->SetSize(900, 600);
        window_->SetMultiSamples(8);
        interactor_->SetRenderWindow(window_);
        interactor_->SetInteractorStyle(style_);
        style_->SetDefaultRenderer(renderer_);
        style_->SetViewer(this);
        outer_ = MakeSurfaceActor(dataset_.outer, false);
        inner_ = MakeSurfaceActor(dataset_.inner, true);
        outerRims_ = MakeRimActor(dataset_, false);
        innerRims_ = MakeRimActor(dataset_, true);
        for (auto* actor : {outer_.GetPointer(), inner_.GetPointer(), outerRims_.GetPointer(), innerRims_.GetPointer()}) {
            renderer_->AddActor(actor);
        }
        stressTab_ = MakeText("  Outer stress  ", 15, true);
        pressureTab_ = MakeText("  Inner pressure  ", 15, true);
        scalarBar_->SetNumberOfLabels(6);
        scalarBar_->SetLabelFormat("%.1f");
        scalarBar_->UnconstrainedFontSizeOn();
        scalarBar_->AnnotationTextScalingOff();
        for (auto* property : {scalarBar_->GetTitleTextProperty(), scalarBar_->GetLabelTextProperty()}) {
            property->SetColor(0.87, 0.93, 0.97);
            property->SetFontFamilyToArial();
            property->ShadowOff();
            property->BoldOff();
            property->ItalicOff();
        }
        scalarBar_->GetTitleTextProperty()->SetFontSize(14);
        scalarBar_->GetLabelTextProperty()->SetFontSize(12);
        renderer_->AddActor2D(scalarBar_);
        resizeCallback_->SetClientData(this);
        resizeCallback_->SetCallback([](vtkObject*, unsigned long, void* clientData, void*) {
            static_cast<PipeViewer*>(clientData)->Layout();
        });
        resizeObserver_ = window_->AddObserver(vtkCommand::WindowResizeEvent, resizeCallback_);
        errorCallback_->SetClientData(&renderError_);
        errorCallback_->SetCallback(CollectError);
        errorObserver_ = window_->AddObserver(vtkCommand::ErrorEvent, errorCallback_);
        SetMode(mode, false);
        ResetCamera();
        Layout();
    }

    ~PipeViewer() {
        style_->SetViewer(nullptr);
        window_->RemoveObserver(resizeObserver_);
        window_->RemoveObserver(errorObserver_);
        interactor_->SetInteractorStyle(nullptr);
        interactor_->SetRenderWindow(nullptr);
        window_->Finalize();
    }

    PipeViewer(const PipeViewer&) = delete;
    PipeViewer& operator=(const PipeViewer&) = delete;

    vtkRenderWindow* GetWindow() const { return window_; }
    vtkRenderWindowInteractor* GetInteractor() const { return interactor_; }
    const std::string& GetMode() const { return mode_; }

    void Run(const fs::path& screenshot, bool renderOnly) {
        if (renderOnly) {
            window_->SetOffScreenRendering(1);
        }
        interactor_->Initialize();
        Render();
        if (!screenshot.empty()) {
            SaveScreenshot(screenshot);
        }
        if (!renderOnly) {
            interactor_->Start();
        }
    }

    void SetMode(const std::string& mode, bool render = true) {
        if (mode != "stress" && mode != "pressure") {
            throw std::runtime_error("Unknown field mode: " + mode);
        }
        mode_ = mode;
        const bool isOuter = mode == "stress";
        outer_->SetVisibility(isOuter);
        outerRims_->SetVisibility(isOuter);
        inner_->SetVisibility(!isOuter);
        innerRims_->SetVisibility(!isOuter);
        auto* actor = isOuter ? outer_.GetPointer() : inner_.GetPointer();
        const char* label = isOuter ? "OUTER / Stress" : "INNER / Pressure";
        window_->SetWindowName((std::string("CSV Pipe Fields - ") + label).c_str());
        scalarBar_->SetLookupTable(actor->GetMapper()->GetLookupTable());
        scalarBar_->SetTitle(isOuter ? "MPa" : "kPa");
        UpdateTab(stressTab_, isOuter);
        UpdateTab(pressureTab_, !isOuter);
        if (render) {
            Render();
        }
    }

    void ResetCamera() {
        auto* camera = renderer_->GetActiveCamera();
        camera->SetPosition(12, 8, 17);
        camera->SetFocalPoint(4, 2, 0.5);
        camera->SetViewUp(0, 1, 0);
        camera->SetViewAngle(30);
        camera->ParallelProjectionOff();
        renderer_->ResetCamera(outer_->GetBounds());
        camera->Zoom(1.12);
        renderer_->ResetCameraClippingRange();
    }

    bool HandleTabClick(int x, int y) {
        if (Contains(stressBounds_, x, y)) {
            SetMode("stress");
            return true;
        }
        if (Contains(pressureBounds_, x, y)) {
            SetMode("pressure");
            return true;
        }
        return false;
    }

    void HandleKey(const std::string& key) {
        if (key == "1" || key == "2") {
            SetMode(key == "1" ? "stress" : "pressure");
        } else if (key == "r") {
            ResetCamera();
            Render();
        } else if (key == "s") {
            SaveScreenshot(executableDirectory_ / "screenshots" / (mode_ + ".png"));
        } else if (key == "q" || key == "escape") {
            interactor_->TerminateApp();
        }
    }

    void SaveScreenshot(const fs::path& path) {
        const auto absolute = fs::absolute(path);
        fs::create_directories(absolute.parent_path());
        Render();
        std::string error;
        vtkNew<vtkCallbackCommand> callback;
        callback->SetClientData(&error);
        callback->SetCallback(CollectError);
        vtkNew<vtkWindowToImageFilter> capture;
        capture->AddObserver(vtkCommand::ErrorEvent, callback);
        capture->SetInput(window_);
        capture->SetInputBufferTypeToRGB();
        capture->ReadFrontBufferOff();
        capture->Update();
        if (!error.empty() || capture->GetOutput()->GetNumberOfPoints() == 0) {
            throw std::runtime_error("Could not capture window: " + error);
        }
        vtkNew<vtkPNGWriter> writer;
        writer->AddObserver(vtkCommand::ErrorEvent, callback);
        const std::string filename = absolute.u8string();
        writer->SetFileName(filename.c_str());
        writer->SetInputConnection(capture->GetOutputPort());
        writer->Write();
        if (!error.empty() || writer->GetErrorCode() != vtkErrorCode::NoError ||
            !fs::is_regular_file(absolute) || fs::file_size(absolute) == 0) {
            throw std::runtime_error("Could not write screenshot " + filename + ": " + error);
        }
        std::cout << "Saved " << filename << '\n' << std::flush;
    }

private:
    vtkSmartPointer<vtkTextActor> MakeText(const char* input, int size, bool bold = false) {
        auto actor = vtkSmartPointer<vtkTextActor>::New();
        actor->SetInput(input);
        actor->SetTextScaleModeToNone();
        auto* property = actor->GetTextProperty();
        property->SetFontFamilyToArial();
        property->SetFontSize(size);
        property->SetBold(bold);
        property->SetColor(0.83, 0.91, 0.97);
        property->ShadowOff();
        renderer_->AddActor2D(actor);
        return actor;
    }

    static void UpdateTab(vtkTextActor* actor, bool selected) {
        auto* property = actor->GetTextProperty();
        property->SetBackgroundColor(selected ? 0.08 : 0.07, selected ? 0.29 : 0.12, selected ? 0.32 : 0.17);
        property->SetBackgroundOpacity(1);
        property->SetColor(selected ? 0.47 : 0.62, selected ? 0.94 : 0.72, selected ? 0.84 : 0.79);
        property->FrameOn();
        property->SetFrameColor(selected ? 0.32 : 0.19, selected ? 0.75 : 0.29, selected ? 0.70 : 0.36);
    }

    static bool Contains(const std::array<double, 4>& bounds, int x, int y) {
        return x >= bounds[0] && x <= bounds[1] && y >= bounds[2] && y <= bounds[3];
    }

    void PlaceTab(vtkTextActor* tab, int x, int y, std::array<double, 4>& bounds) {
        tab->SetPosition(x, y);
        double size[2] = {0, 0};
        tab->GetSize(renderer_, size);
        bounds = {{x - 6.0, x + size[0] + 6.0, y - 6.0, y + size[1] + 6.0}};
    }

    void Layout() {
        const int* size = window_->GetSize();
        const int width = std::max(size[0], 1);
        const int height = std::max(size[1], 1);
        PlaceTab(stressTab_, 22, height - 44, stressBounds_);
        const int secondX = static_cast<int>(std::ceil(stressBounds_[1])) + 18;
        double pressureSize[2] = {0, 0};
        pressureTab_->GetSize(renderer_, pressureSize);
        const bool stacked = secondX + pressureSize[0] + 22 > width;
        PlaceTab(pressureTab_, stacked ? 22 : secondX,
            height - (stacked ? 82 : 44), pressureBounds_);
        scalarBar_->SetPosition(width < 600 ? 0.78 : 0.83, 0.16);
        scalarBar_->SetWidth(width < 600 ? 0.20 : 0.14);
        const double top = std::max(0.24, 1.0 - (stacked ? 120.0 : 85.0) / height);
        scalarBar_->SetHeight(std::min(0.61, top - 0.16));
    }

    void Render() {
        renderError_.clear();
        window_->Render();
        if (!renderError_.empty()) {
            throw std::runtime_error("VTK render failed: " + renderError_);
        }
    }

    const Dataset& dataset_;
    fs::path executableDirectory_;
    std::string mode_;
    std::string renderError_;
    vtkNew<vtkRenderer> renderer_;
    vtkNew<vtkRenderWindow> window_;
    vtkNew<vtkRenderWindowInteractor> interactor_;
    vtkNew<PipeInteractorStyle> style_;
    vtkNew<vtkScalarBarActor> scalarBar_;
    vtkSmartPointer<vtkActor> outer_, inner_, outerRims_, innerRims_;
    vtkSmartPointer<vtkTextActor> stressTab_, pressureTab_;
    vtkNew<vtkCallbackCommand> resizeCallback_;
    vtkNew<vtkCallbackCommand> errorCallback_;
    unsigned long resizeObserver_ = 0;
    unsigned long errorObserver_ = 0;
    std::array<double, 4> stressBounds_{};
    std::array<double, 4> pressureBounds_{};
};

void PipeInteractorStyle::OnLeftButtonDown() {
    try {
        const int* point = this->Interactor->GetEventPosition();
        if (viewer_ && viewer_->HandleTabClick(point[0], point[1])) {
            return;
        }
        this->Superclass::OnLeftButtonDown();
    } catch (const std::exception& error) {
        std::cerr << "CSV viewer interaction error: " << error.what() << '\n';
    }
}

void PipeInteractorStyle::OnKeyPress() {
    try {
        const auto key = KeySymbol(this->Interactor);
        if (viewer_ && IsCustomKey(key)) {
            viewer_->HandleKey(key);
            return;
        }
        this->Superclass::OnKeyPress();
    } catch (const std::exception& error) {
        std::cerr << "CSV viewer interaction error: " << error.what() << '\n';
    }
}

void PipeInteractorStyle::OnChar() {
    // Native VTK sends CharEvent after KeyPressEvent; do not run VTK's S/R/Q defaults twice.
    if (!IsCustomKey(KeySymbol(this->Interactor))) {
        this->Superclass::OnChar();
    }
}

int RunApplication(const std::vector<std::string>& arguments, const fs::path& executableDirectory) {
    try {
        const auto options = ParseOptions(arguments, executableDirectory);
        if (options.help) {
            PrintHelp();
            return 0;
        }
        const auto dataset = LoadDataset(options.data);
        PrintSummary(dataset, std::cout);
        std::cout << std::flush;
        if (!options.validateOnly) {
            PipeViewer viewer(dataset, executableDirectory, options.view);
            viewer.Run(options.screenshot, options.renderOnly);
        }
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "CSV viewer error: " << error.what() << '\n';
        return 1;
    }
}

} // namespace pipe_demo

#ifdef _WIN32
namespace {

std::string Utf8(const wchar_t* value) {
    const int length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, nullptr, 0, nullptr, nullptr);
    if (length == 0) {
        throw std::runtime_error("Cannot convert command-line argument to UTF-8");
    }
    std::string result(static_cast<std::size_t>(length), '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, result.data(), length, nullptr, nullptr) == 0) {
        throw std::runtime_error("Cannot convert command-line argument to UTF-8");
    }
    result.pop_back();
    return result;
}

std::filesystem::path ExecutableDirectory() {
    std::vector<wchar_t> buffer(1024);
    for (;;) {
        const DWORD length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
        if (length == 0) {
            throw std::runtime_error("Cannot locate executable directory");
        }
        if (length < buffer.size()) {
            return std::filesystem::path(std::wstring(buffer.data(), length)).parent_path();
        }
        if (buffer.size() >= 32768) {
            throw std::runtime_error("Executable path is too long");
        }
        buffer.resize(buffer.size() * 2);
    }
}

} // namespace

int wmain(int argc, wchar_t* argv[]) {
    try {
        std::vector<std::string> arguments;
        for (int i = 1; i < argc; ++i) {
            arguments.push_back(Utf8(argv[i]));
        }
        return pipe_demo::RunApplication(arguments, ExecutableDirectory());
    } catch (const std::exception& error) {
        std::cerr << "CSV viewer error: " << error.what() << '\n';
        return 1;
    }
}
#else
int main(int argc, char* argv[]) {
    std::vector<std::string> arguments(argv + 1, argv + argc);
    return pipe_demo::RunApplication(arguments, std::filesystem::absolute(argv[0]).parent_path());
}
#endif
