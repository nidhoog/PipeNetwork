// ============================================================================
// Particle Flow Demo — water flow + electric current particles with direction
// ============================================================================

#include <vtkActor.h>
#include <vtkAppendPolyData.h>
#include <vtkAutoInit.h>
#include <vtkConeSource.h>
#include <vtkCallbackCommand.h>
#include <vtkCamera.h>
#include <vtkCellArray.h>
#include <vtkCubeSource.h>
#include <vtkDoubleArray.h>
#include <vtkGlyph3DMapper.h>
#include <vtkInteractorStyleTrackballCamera.h>
#include <vtkPointData.h>
#include <vtkPoints.h>
#include <vtkPolyData.h>
#include <vtkPolyDataMapper.h>
#include <vtkProperty.h>
#include <vtkRenderWindow.h>
#include <vtkRenderWindowInteractor.h>
#include <vtkRenderer.h>
#include <vtkSmartPointer.h>
#include <vtkSphereSource.h>
#include <vtkTubeFilter.h>

#include <chrono>
#include <cmath>
#include <cstdio>
#include <vector>

VTK_MODULE_INIT(vtkRenderingOpenGL2);
VTK_MODULE_INIT(vtkInteractionStyle);

// ============================================================================
// Vec3
// ============================================================================

struct Vec3 { double x, y, z; };

Vec3 operator+(Vec3 a, Vec3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
Vec3 operator-(Vec3 a, Vec3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
Vec3 operator*(double s, Vec3 v) { return {s * v.x, s * v.y, s * v.z}; }
double dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec3 cross(Vec3 a, Vec3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
double len(Vec3 v) { return std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z); }
Vec3 norm(Vec3 v) { double l = len(v); return l > 1e-12 ? Vec3{v.x / l, v.y / l, v.z / l} : Vec3{1, 0, 0}; }

// ============================================================================
// Pipe path
// ============================================================================

struct PipePath {
    std::vector<Vec3> pts;
    double radius;
};

std::vector<Vec3> samplePipePath(const PipePath& p, double sampleDist) {
    std::vector<Vec3> out;
    if (p.pts.size() < 2) return out;
    out.push_back(p.pts[0]);
    for (size_t i = 1; i < p.pts.size(); ++i) {
        Vec3 a = p.pts[i - 1], b = p.pts[i];
        double segLen = len(b - a);
        int nSteps = std::max(1, (int)(segLen / sampleDist));
        for (int s = 1; s <= nSteps; ++s) {
            double t = (double)s / nSteps;
            out.push_back(a + t * (b - a));
        }
    }
    return out;
}

// ============================================================================
// Frenet frame
// ============================================================================

struct Frame { Vec3 T, N, B; };

std::vector<Frame> buildFrenetFrames(const std::vector<Vec3>& curve) {
    std::vector<Frame> frames(curve.size());
    if (curve.size() < 2) return frames;

    for (size_t i = 0; i < curve.size(); ++i) {
        if (i == 0)
            frames[i].T = norm(curve[1] - curve[0]);
        else if (i == curve.size() - 1)
            frames[i].T = norm(curve.back() - curve[curve.size() - 2]);
        else
            frames[i].T = norm(curve[i + 1] - curve[i - 1]);
    }

    Vec3 arbitrary = {0, 0, 1};
    if (std::abs(dot(arbitrary, frames[0].T)) > 0.99) arbitrary = {0, 1, 0};
    frames[0].N = norm(cross(frames[0].T, cross(arbitrary, frames[0].T)));
    frames[0].B = cross(frames[0].T, frames[0].N);

    for (size_t i = 1; i < curve.size(); ++i) {
        Vec3 prevN = frames[i - 1].N;
        Vec3 T_prev = frames[i - 1].T, T_cur = frames[i].T;
        Vec3 axis = cross(T_prev, T_cur);
        double axisLen = len(axis);
        if (axisLen < 1e-10) {
            frames[i].N = prevN;
        } else {
            axis = norm(axis);
            double angle = std::asin(std::min(1.0, axisLen));
            double c = std::cos(angle), s = std::sin(angle);
            frames[i].N = c * prevN + s * cross(axis, prevN) + (1 - c) * dot(axis, prevN) * axis;
            frames[i].N = norm(frames[i].N - dot(frames[i].N, T_cur) * T_cur);
        }
        frames[i].B = cross(T_cur, frames[i].N);
    }
    return frames;
}

// ============================================================================
// Build offset curves (inside-pipe streamlines, used only for particle paths)
// ============================================================================

struct CurveSet {
    std::vector<std::vector<Vec3>> curves;
    std::vector<double> speeds;
    std::vector<std::vector<Vec3>> directions; // tangent at each sample point
};

CurveSet buildCurves(const PipePath& p, double sampleDist, int radial, int rings, double maxSpeed) {
    auto curve = samplePipePath(p, sampleDist);
    auto frames = buildFrenetFrames(curve);
    double R = p.radius;

    CurveSet result;
    result.curves.reserve(radial * rings);

    for (int ring = 1; ring <= rings; ++ring) {
        double offsetR = R * (double)ring / (rings + 0.5);
        int nPts = (ring == 1) ? 1 : radial * ring;
        for (int a = 0; a < nPts; ++a) {
            double angle = 6.28318530718 * a / nPts;
            double rNorm = offsetR / R;
            double speed = maxSpeed * (1.0 - rNorm * rNorm);

            std::vector<Vec3> slCurve(curve.size());
            std::vector<Vec3> slDirs(curve.size());
            for (size_t i = 0; i < curve.size(); ++i) {
                slCurve[i] = curve[i] + offsetR * (std::cos(angle) * frames[i].N
                                                 + std::sin(angle) * frames[i].B);
                slDirs[i] = frames[i].T; // flow direction = tangent
            }
            result.curves.push_back(std::move(slCurve));
            result.directions.push_back(std::move(slDirs));
            result.speeds.push_back(speed);
        }
    }
    return result;
}

// ============================================================================
// Pipe surface
// ============================================================================

vtkSmartPointer<vtkActor> buildPipeSurf(const PipePath& p, double r, double g, double b, double alpha) {
    auto pts = vtkSmartPointer<vtkPoints>::New();
    pts->SetNumberOfPoints((vtkIdType)p.pts.size());
    for (size_t i = 0; i < p.pts.size(); ++i)
        pts->SetPoint((vtkIdType)i, p.pts[i].x, p.pts[i].y, p.pts[i].z);
    auto lines = vtkSmartPointer<vtkCellArray>::New();
    lines->InsertNextCell((vtkIdType)p.pts.size());
    for (vtkIdType i = 0; i < (vtkIdType)p.pts.size(); ++i)
        lines->InsertCellPoint(i);
    auto pd = vtkSmartPointer<vtkPolyData>::New();
    pd->SetPoints(pts);
    pd->SetLines(lines);
    auto tube = vtkSmartPointer<vtkTubeFilter>::New();
    tube->SetInputData(pd);
    tube->SetRadius(p.radius);
    tube->SetNumberOfSides(32);
    tube->CappingOn();
    auto mapper = vtkSmartPointer<vtkPolyDataMapper>::New();
    mapper->SetInputConnection(tube->GetOutputPort());
    auto actor = vtkSmartPointer<vtkActor>::New();
    actor->SetMapper(mapper);
    actor->GetProperty()->SetColor(r, g, b);
    actor->GetProperty()->SetOpacity(alpha);
    actor->GetProperty()->SetAmbient(0.15);
    actor->GetProperty()->SetDiffuse(0.45);
    actor->GetProperty()->SetSpecular(0.6);
    actor->GetProperty()->SetSpecularPower(80);
    return actor;
}

// ============================================================================
// Equipment box
// ============================================================================

vtkSmartPointer<vtkActor> makeBox(double cx, double cy, double cz,
                                   double sx, double sy, double sz,
                                   double r, double g, double b) {
    auto cube = vtkSmartPointer<vtkCubeSource>::New();
    cube->SetXLength(sx);
    cube->SetYLength(sy);
    cube->SetZLength(sz);
    cube->SetCenter(cx, cy, cz);
    auto m = vtkSmartPointer<vtkPolyDataMapper>::New();
    m->SetInputConnection(cube->GetOutputPort());
    auto a = vtkSmartPointer<vtkActor>::New();
    a->SetMapper(m);
    a->GetProperty()->SetColor(r, g, b);
    a->GetProperty()->SetSpecular(0.6);
    a->GetProperty()->SetSpecularPower(80);
    return a;
}

// ============================================================================
// Flow particle system — arrow glyphs oriented along flow direction
// ============================================================================

struct FlowP { int curveIdx; double t; double speed; };

struct FlowPSys {
    std::vector<FlowP> particles;
    const CurveSet* curveSet;
    vtkSmartPointer<vtkPoints> pts;
    vtkSmartPointer<vtkDoubleArray> vecs;
    vtkSmartPointer<vtkPolyData> polyData;
    vtkSmartPointer<vtkActor> actor;
};

struct Anim { FlowPSys *w1, *w2, *r, *c1, *c2, *riser; vtkRenderWindow *win;
              int frameCount; double dt;
              std::chrono::steady_clock::time_point lastPrint;
              std::chrono::steady_clock::time_point lastFrame; };

// ============================================================================
// Custom glyph sources — all point +X (glyph mapper aligns X to flow vector)
// ============================================================================

// Prolate ellipsoid: stretched along +X (long axis 0.18, short axes 0.08)
vtkSmartPointer<vtkPolyData> makeEllipsoid() {
    double a = 0.18, b = 0.08;
    int nPhi = 20, nTheta = 20;
    auto pts = vtkSmartPointer<vtkPoints>::New();
    for (int i = 0; i <= nPhi; ++i) {
        double phi = 3.14159265359 * i / nPhi; // 0 to π
        for (int j = 0; j < nTheta; ++j) {
            double th = 6.28318530718 * j / nTheta;
            double x = a * std::cos(phi);
            double y = b * std::sin(phi) * std::cos(th);
            double z = b * std::sin(phi) * std::sin(th);
            pts->InsertNextPoint(x, y, z);
        }
    }
    auto cells = vtkSmartPointer<vtkCellArray>::New();
    for (int i = 0; i < nPhi; ++i) {
        for (int j = 0; j < nTheta; ++j) {
            int jn = (j + 1) % nTheta;
            vtkIdType v00 = i * nTheta + j, v10 = (i + 1) * nTheta + j;
            vtkIdType v01 = i * nTheta + jn, v11 = (i + 1) * nTheta + jn;
            cells->InsertNextCell(3); cells->InsertCellPoint(v00); cells->InsertCellPoint(v10); cells->InsertCellPoint(v01);
            cells->InsertNextCell(3); cells->InsertCellPoint(v10); cells->InsertCellPoint(v11); cells->InsertCellPoint(v01);
        }
    }
    auto pd = vtkSmartPointer<vtkPolyData>::New();
    pd->SetPoints(pts); pd->SetPolys(cells);
    return pd;
}

// Comet: spherical head at +X + thin cone tail extending to -X
vtkSmartPointer<vtkPolyData> makeComet() {
    auto head = vtkSmartPointer<vtkSphereSource>::New();
    head->SetCenter(0.12, 0, 0);
    head->SetRadius(0.08);
    head->SetThetaResolution(12);
    head->SetPhiResolution(12);

    auto tail = vtkSmartPointer<vtkConeSource>::New();
    tail->SetCenter(-0.12, 0, 0);
    tail->SetDirection(-1, 0, 0);
    tail->SetHeight(0.45);
    tail->SetRadius(0.025);
    tail->SetResolution(8);

    auto append = vtkSmartPointer<vtkAppendPolyData>::New();
    append->AddInputConnection(head->GetOutputPort());
    append->AddInputConnection(tail->GetOutputPort());
    append->Update();
    return append->GetOutput();
}

FlowPSys buildFlowPSys(const CurveSet& cs, int nP, double speedMult,
                        double scale, vtkSmartPointer<vtkPolyData> source,
                        double r, double g, double b) {
    FlowPSys sys;
    sys.curveSet = &cs;
    const auto& curves = cs.curves;
    const auto& speeds = cs.speeds;
    if (curves.empty()) return sys;

    sys.particles.resize(nP);
    sys.pts = vtkSmartPointer<vtkPoints>::New();
    sys.pts->SetNumberOfPoints(nP);

    auto vecs = vtkSmartPointer<vtkDoubleArray>::New();
    vecs->SetName("Direction");
    vecs->SetNumberOfComponents(3);
    vecs->SetNumberOfTuples(nP);

    for (int i = 0; i < nP; ++i) {
        int si = i % (int)curves.size();
        sys.particles[i].curveIdx = si;
        sys.particles[i].t = (double)(i % 29) / 29.0;
        sys.particles[i].speed = speedMult * speeds[si] * (0.7 + 0.6 * ((double)(i % 13) / 13.0));

        const auto& cv = curves[si];
        double t = std::fmod(sys.particles[i].t, 1.0);
        if (t < 0) t += 1.0;
        size_t n = cv.size(), seg = (size_t)(t * (n - 1));
        if (seg >= n - 1) seg = n - 2;
        double lt = t * (n - 1) - seg;
        Vec3 p = cv[seg] + lt * (cv[seg + 1] - cv[seg]);
        sys.pts->SetPoint(i, p.x, p.y, p.z);

        const auto& dirs = cs.directions[si];
        Vec3 d = dirs[seg];
        vecs->SetTuple3(i, d.x, d.y, d.z);
    }

    sys.vecs = vecs;
    sys.polyData = vtkSmartPointer<vtkPolyData>::New();
    sys.polyData->SetPoints(sys.pts);
    sys.polyData->GetPointData()->SetVectors(vecs);

    auto mapper = vtkSmartPointer<vtkGlyph3DMapper>::New();
    mapper->SetInputData(sys.polyData);
    mapper->SetSourceData(source);
    mapper->SetScaleFactor(scale);
    mapper->SetScaleModeToNoDataScaling();
    mapper->OrientOn();
    mapper->SetOrientationModeToDirection();
    sys.actor = vtkSmartPointer<vtkActor>::New();
    sys.actor->SetMapper(mapper);
    sys.actor->GetProperty()->SetColor(r, g, b);
    sys.actor->GetProperty()->SetAmbient(0.5);
    sys.actor->GetProperty()->SetDiffuse(0.8);
    sys.actor->GetProperty()->SetSpecular(0.5);
    sys.actor->GetProperty()->SetSpecularPower(60);
    return sys;
}

// update particle positions and orientations
void updateParticles(FlowPSys& sys, double dt) {
    const auto& cs = *sys.curveSet;
    for (size_t i = 0; i < sys.particles.size(); ++i) {
        auto& fp = sys.particles[i];
        fp.t += fp.speed * dt;
        double t = std::fmod(fp.t, 1.0);
        if (t < 0) t += 1.0;
        const auto& cv = cs.curves[fp.curveIdx];
        size_t n = cv.size(), seg = (size_t)(t * (n - 1));
        if (seg >= n - 1) seg = n - 2;
        double lt = t * (n - 1) - seg;
        Vec3 p = cv[seg] + lt * (cv[seg + 1] - cv[seg]);
        sys.pts->SetPoint((vtkIdType)i, p.x, p.y, p.z);
        const auto& dirs = cs.directions[fp.curveIdx];
        Vec3 d = dirs[seg] + lt * (dirs[seg + 1] - dirs[seg]);
        double dl = len(d); if (dl > 1e-12) d = (1.0 / dl) * d;
        sys.vecs->SetTuple3((vtkIdType)i, d.x, d.y, d.z);
    }
    sys.pts->Modified();
    sys.vecs->Modified();
}

void updateAll(Anim& d) {
    updateParticles(*d.w1, d.dt); updateParticles(*d.w2, d.dt);
    updateParticles(*d.r,  d.dt);
    updateParticles(*d.c1, d.dt); updateParticles(*d.c2, d.dt);
    updateParticles(*d.riser, d.dt);
}

// ============================================================================
// main
// ============================================================================

int main() {
    printf("Particle Flow Demo — Water + Electric Current\n\n");
    fflush(stdout);

    // --- Pipe definitions ---
    // Main water pipe (blue)
    PipePath waterP;
    waterP.radius = 0.35;
    waterP.pts = {{-7, 0, 0}, {-5, 1.8, 1.2}, {-2.5, -1.5, 2}, {0, 2, 1.5},
                  {2.5, -1.5, 0.5}, {5, 1.8, -0.8}, {7, 0, -1.5}};

    // Electric current pipe (orange)
    PipePath currP;
    currP.radius = 0.22;
    currP.pts = {{-7, -2.2, 0}, {-3.5, -2.8, 0.4}, {0, -2, -0.2}, {3.5, -2.6, 0.3}, {7, -2.2, -0.1}};

    // Return pipe (blue)
    PipePath retP;
    retP.radius = 0.30;
    retP.pts = {{7, 0, -1.5}, {6, -0.8, -2.5}, {3, -0.5, -3}, {-0.5, -0.8, -2.5},
                {-3.5, -0.5, -3}, {-7, 0, -2.5}};

    // Secondary water pipe (cyan, upper loop)
    PipePath water2P;
    water2P.radius = 0.28;
    water2P.pts = {{-5, 3.5, 0.5}, {-2, 4.5, 1.5}, {1, 3.8, 2.5}, {4, 4.2, 1},
                   {7, 3, 0}, {5, 1.5, 0.5}, {2, 2.5, -0.5}, {-2, 2, -1}, {-5, 3.5, 0.5}};

    // Secondary current pipe (yellow, lower loop)
    PipePath curr2P;
    curr2P.radius = 0.20;
    curr2P.pts = {{-6, -4.5, 0.5}, {-2, -5, 1.2}, {2, -4.5, 0.8}, {5, -4.8, -0.2},
                  {3, -3.5, 0.3}, {0, -3.2, -0.2}, {-3, -3.5, 0.5}, {-6, -4.5, 0.5}};

    // Vertical riser (green, connects upper and lower)
    PipePath riserP;
    riserP.radius = 0.18;
    riserP.pts = {{-2.5, 2.2, -0.5}, {-2, 1, -0.3}, {-2.5, 0, -0.2}, {-2, -1.5, -0.4}, {-2.5, -3.5, -0.3}};

    // --- Renderer ---
    auto renderer = vtkSmartPointer<vtkRenderer>::New();
    renderer->SetBackground(0.04, 0.04, 0.08);
    auto window = vtkSmartPointer<vtkRenderWindow>::New();
    window->AddRenderer(renderer);
    window->SetSize(1600, 900);
    window->SetWindowName("Particle Flow — Water + Electric Current");

    // --- Pipe surfaces (very transparent) ---
    printf("Building pipes...\n"); fflush(stdout);
    renderer->AddActor(buildPipeSurf(waterP, 0.2, 0.5, 0.85, 0.15));
    renderer->AddActor(buildPipeSurf(water2P, 0.15, 0.55, 0.9, 0.12));
    renderer->AddActor(buildPipeSurf(currP, 0.9, 0.5, 0.15, 0.15));
    renderer->AddActor(buildPipeSurf(curr2P, 1.0, 0.55, 0.1, 0.12));
    renderer->AddActor(buildPipeSurf(retP, 0.2, 0.45, 0.75, 0.12));
    renderer->AddActor(buildPipeSurf(riserP, 0.2, 0.7, 0.35, 0.15));

    // --- Equipment ---
    renderer->AddActor(makeBox(-7.0, 0.0, -1.25, 1.4, 1.2, 2.8, 0.18, 0.45, 0.7));
    renderer->AddActor(makeBox(-7.0, -2.2, -0.05, 1.4, 1.0, 0.4, 0.9, 0.5, 0.1));
    renderer->AddActor(makeBox(7.0, -1.1, -0.8, 1.2, 2.4, 1.8, 0.3, 0.3, 0.35));
    // Riser equipment
    renderer->AddActor(makeBox(-2.5, -3.5, -0.6, 0.8, 0.6, 0.8, 0.2, 0.6, 0.3));
    renderer->AddActor(makeBox(-2.5, 2.2, -0.8, 0.8, 0.6, 0.8, 0.2, 0.6, 0.3));

    PipePath c1; c1.radius = 0.14; c1.pts = {{7, 0, -1.5}, {7, -2.2, -0.1}};
    renderer->AddActor(buildPipeSurf(c1, 0.3, 0.5, 0.7, 0.15));
    PipePath c2; c2.radius = 0.14; c2.pts = {{-7, -2.2, 0}, {-7, 0, -2.5}};
    renderer->AddActor(buildPipeSurf(c2, 0.3, 0.5, 0.7, 0.15));

    // --- Build flow curves ---
    printf("Building flow curves...\n"); fflush(stdout);
    auto w1Curves = buildCurves(waterP, 0.15, 8, 5, 2.8);
    printf("  Water1: %zu curves\n", w1Curves.curves.size());
    auto w2Curves = buildCurves(water2P, 0.12, 7, 4, 2.4);
    printf("  Water2: %zu curves\n", w2Curves.curves.size());
    auto rCurves = buildCurves(retP, 0.15, 6, 4, 2.5);
    printf("  Return: %zu curves\n", rCurves.curves.size());
    auto c1Curves = buildCurves(currP, 0.15, 6, 4, 1.8);
    printf("  Current1: %zu curves\n", c1Curves.curves.size());
    auto c2Curves = buildCurves(curr2P, 0.12, 6, 4, 1.6);
    printf("  Current2: %zu curves\n", c2Curves.curves.size());
    auto riserCurves = buildCurves(riserP, 0.12, 5, 3, 2.0);
    printf("  Riser: %zu curves\n", riserCurves.curves.size());

    // --- Particle systems (2,300 total) ---
    printf("Building particles...\n"); fflush(stdout);
    // Water: teardrop shape, current: comet shape
    auto dropSrc = makeEllipsoid();
    auto cometSrc = makeComet();

    auto w1PS = buildFlowPSys(w1Curves, 600, 0.06, 0.25, dropSrc, 0.15, 0.65, 1.0);
    auto w2PS = buildFlowPSys(w2Curves, 400, 0.05, 0.24, dropSrc, 0.1, 0.6, 0.95);
    auto rPS  = buildFlowPSys(rCurves,  400, 0.05, 0.24, dropSrc, 0.2, 0.6, 0.9);
    auto c1PS = buildFlowPSys(c1Curves, 400, 0.10, 0.24, cometSrc, 1.0, 0.75, 0.15);
    auto c2PS = buildFlowPSys(c2Curves, 300, 0.09, 0.22, cometSrc, 1.0, 0.8, 0.25);
    auto riserPS = buildFlowPSys(riserCurves, 200, 0.07, 0.22, cometSrc, 0.1, 0.8, 0.4);
    renderer->AddActor(w1PS.actor);
    renderer->AddActor(w2PS.actor);
    renderer->AddActor(rPS.actor);
    renderer->AddActor(c1PS.actor);
    renderer->AddActor(c2PS.actor);
    renderer->AddActor(riserPS.actor);
    printf("  Particles: w1=%zu w2=%zu ret=%zu c1=%zu c2=%zu riser=%zu = %zu total\n",
           w1PS.particles.size(), w2PS.particles.size(), rPS.particles.size(),
           c1PS.particles.size(), c2PS.particles.size(), riserPS.particles.size(),
           w1PS.particles.size() + w2PS.particles.size() + rPS.particles.size()
           + c1PS.particles.size() + c2PS.particles.size() + riserPS.particles.size());
    fflush(stdout);

    // --- Camera ---
    renderer->GetActiveCamera()->SetPosition(0, -14, 6);
    renderer->GetActiveCamera()->SetFocalPoint(0, -0.5, -0.5);
    renderer->GetActiveCamera()->SetViewUp(0, 0, 1);
    renderer->ResetCamera();

    // --- Animation ---
    auto interactor = vtkSmartPointer<vtkRenderWindowInteractor>::New();
    interactor->SetRenderWindow(window);
    auto style = vtkSmartPointer<vtkInteractorStyleTrackballCamera>::New();
    interactor->SetInteractorStyle(style);

    Anim anim = {&w1PS, &w2PS, &rPS, &c1PS, &c2PS, &riserPS, window, 0, 0.016,
                 std::chrono::steady_clock::now(), std::chrono::steady_clock::now()};

    // Timer: update particles + render + FPS + CPU/GPU profiling
    auto timer = vtkSmartPointer<vtkCallbackCommand>::New();
    timer->SetCallback([](vtkObject*, unsigned long, void* cd, void*) {
        auto* d = static_cast<Anim*>(cd);
        auto t0 = std::chrono::steady_clock::now();

        d->dt = std::chrono::duration<double>(t0 - d->lastFrame).count();
        if (d->dt > 0.1) d->dt = 0.033; // cap spikes
        updateAll(*d);

        auto t1 = std::chrono::steady_clock::now();
        d->win->Render();
        auto t2 = std::chrono::steady_clock::now();

        double cpuMs = std::chrono::duration<double>(t1 - t0).count() * 1000;
        double gpuMs = std::chrono::duration<double>(t2 - t1).count() * 1000;
        d->frameCount++;

        auto now = t2;
        double elapsed = std::chrono::duration<double>(now - d->lastPrint).count();
        if (elapsed >= 2.0) {
            double fps = d->frameCount / elapsed;
            printf("  FPS: %.1f | CPU: %.1f ms | Render: %.1f ms | %zu pts\n",
                   fps, cpuMs, gpuMs,
                   d->w1->particles.size() + d->w2->particles.size()
                   + d->r->particles.size() + d->c1->particles.size()
                   + d->c2->particles.size() + d->riser->particles.size());
            fflush(stdout);
            d->frameCount = 0;
            d->lastPrint = now;
        }
        d->lastFrame = now;
    });
    timer->SetClientData(&anim);
    interactor->AddObserver(vtkCommand::TimerEvent, timer);

    // Interaction: keep particles flowing during mouse drag
    auto intCb = vtkSmartPointer<vtkCallbackCommand>::New();
    intCb->SetCallback([](vtkObject*, unsigned long, void* cd, void*) {
        auto* d = static_cast<Anim*>(cd);
        auto now = std::chrono::steady_clock::now();
        d->dt = std::chrono::duration<double>(now - d->lastFrame).count();
        if (d->dt > 0.1) d->dt = 0.033;
        updateAll(*d);
        d->frameCount++;
        double elapsed = std::chrono::duration<double>(now - d->lastPrint).count();
        if (elapsed >= 2.0) {
            double fps = d->frameCount / elapsed;
            printf("  FPS: %.1f  particles: %zu\n", fps,
                   d->w1->particles.size() + d->w2->particles.size()
                   + d->r->particles.size() + d->c1->particles.size()
                   + d->c2->particles.size() + d->riser->particles.size());
            fflush(stdout);
            d->frameCount = 0;
            d->lastPrint = now;
        }
        d->lastFrame = now;
    });
    intCb->SetClientData(&anim);
    interactor->AddObserver(vtkCommand::InteractionEvent, intCb);

    printf("Starting...\n"); fflush(stdout);
    window->Render();
    interactor->CreateRepeatingTimer(33);
    interactor->Start();
    return 0;
}
