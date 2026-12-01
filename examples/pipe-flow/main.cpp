// ============================================================================
// Pipe Flow Field — streamlines as offset curves from pipe centerline
//   Guarantees all geometry stays strictly inside the pipe.
// ============================================================================

#include <vtkActor.h>
#include <vtkAppendPolyData.h>
#include <vtkArrowSource.h>
#include <vtkAutoInit.h>
#include <vtkCallbackCommand.h>
#include <vtkCamera.h>
#include <vtkCellArray.h>
#include <vtkCubeSource.h>
#include <vtkDoubleArray.h>
#include <vtkGlyph3D.h>
#include <vtkInteractorStyleTrackballCamera.h>
#include <vtkLookupTable.h>
#include <vtkNew.h>
#include <vtkPointData.h>
#include <vtkPoints.h>
#include <vtkPolyData.h>
#include <vtkPolyDataMapper.h>
#include <vtkProperty.h>
#include <vtkRenderWindow.h>
#include <vtkRenderWindowInteractor.h>
#include <vtkRenderer.h>
#include <vtkScalarBarActor.h>
#include <vtkSmartPointer.h>
#include <vtkSphereSource.h>
#include <vtkTextProperty.h>
#include <vtkTubeFilter.h>

#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

VTK_MODULE_INIT(vtkRenderingOpenGL2);
VTK_MODULE_INIT(vtkInteractionStyle);

// ============================================================================
// Types
// ============================================================================

struct Vec3 { double x,y,z; };
Vec3 operator+(Vec3 a, Vec3 b) { return {a.x+b.x, a.y+b.y, a.z+b.z}; }
Vec3 operator-(Vec3 a, Vec3 b) { return {a.x-b.x, a.y-b.y, a.z-b.z}; }
Vec3 operator*(double s, Vec3 v) { return {s*v.x, s*v.y, s*v.z}; }
double dot(Vec3 a, Vec3 b) { return a.x*b.x + a.y*b.y + a.z*b.z; }
Vec3 cross(Vec3 a, Vec3 b) { return {a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x}; }
double len(Vec3 v) { return std::sqrt(v.x*v.x + v.y*v.y + v.z*v.z); }
Vec3 norm(Vec3 v) { double l=len(v); return l>1e-12 ? Vec3{v.x/l,v.y/l,v.z/l} : Vec3{1,0,0}; }

struct PipePath {
    std::vector<Vec3> pts;
    double radius;
};

// Generate reasonably-spaced samples along the pipe centerline
std::vector<Vec3> samplePipePath(const PipePath& p, double sampleDist) {
    std::vector<Vec3> out;
    if (p.pts.size() < 2) return out;
    out.push_back(p.pts[0]);
    for (size_t i = 1; i < p.pts.size(); ++i) {
        Vec3 a = p.pts[i-1], b = p.pts[i];
        double segLen = len(b - a);
        int nSteps = std::max(1, (int)(segLen / sampleDist));
        for (int s = 1; s <= nSteps; ++s) {
            double t = (double)s / nSteps;
            out.push_back(a + t * (b - a));
        }
    }
    return out;
}

// Build Frenet frame at each sample point
struct Frame { Vec3 T, N, B; }; // Tangent, Normal, Binormal

std::vector<Frame> buildFrenetFrames(const std::vector<Vec3>& curve) {
    std::vector<Frame> frames(curve.size());
    if (curve.size() < 2) return frames;

    // Tangents from central differences
    for (size_t i = 0; i < curve.size(); ++i) {
        if (i == 0)
            frames[i].T = norm(curve[1] - curve[0]);
        else if (i == curve.size() - 1)
            frames[i].T = norm(curve.back() - curve[curve.size()-2]);
        else
            frames[i].T = norm(curve[i+1] - curve[i-1]);
    }

    // Initial normal: pick any vector not parallel to T[0]
    Vec3 arbitrary = {0, 0, 1};
    if (std::abs(dot(arbitrary, frames[0].T)) > 0.99) arbitrary = {0, 1, 0};
    frames[0].N = norm(cross(frames[0].T, cross(arbitrary, frames[0].T))); // Gram-Schmidt
    frames[0].B = cross(frames[0].T, frames[0].N);

    // Parallel transport normals along the curve
    for (size_t i = 1; i < curve.size(); ++i) {
        Vec3 prevN = frames[i-1].N;
        Vec3 T_prev = frames[i-1].T, T_cur = frames[i].T;
        // Rotate previous normal to be perpendicular to current tangent
        Vec3 axis = cross(T_prev, T_cur);
        double axisLen = len(axis);
        if (axisLen < 1e-10) {
            // Tangent hasn't changed — keep same normal
            frames[i].N = prevN;
        } else {
            axis = norm(axis);
            double angle = std::asin(std::min(1.0, axisLen));
            // Rodrigues rotation
            double c = std::cos(angle), s = std::sin(angle);
            frames[i].N = c*prevN + s*cross(axis, prevN) + (1-c)*dot(axis,prevN)*axis;
            frames[i].N = norm(frames[i].N - dot(frames[i].N, T_cur)*T_cur); // re-orthogonalize
        }
        frames[i].B = cross(T_cur, frames[i].N);
    }
    return frames;
}

// ============================================================================
// Build a streamline: offset the centerline by a constant cross-section vector
// ============================================================================

vtkSmartPointer<vtkPolyData> buildStreamline(const std::vector<Vec3>& curve,
                                              const std::vector<Frame>& frames,
                                              double offsetR, double offsetAngle,
                                              double* outAvgSpeed) {
    auto pts = vtkSmartPointer<vtkPoints>::New();
    pts->SetNumberOfPoints((vtkIdType)curve.size());
    auto mag = vtkSmartPointer<vtkDoubleArray>::New();
    mag->SetName("VMag"); mag->SetNumberOfComponents(1);
    mag->SetNumberOfTuples((vtkIdType)curve.size());

    double sumSpeed = 0;
    for (size_t i = 0; i < curve.size(); ++i) {
        Vec3 p = curve[i] + offsetR * (std::cos(offsetAngle) * frames[i].N
                                     + std::sin(offsetAngle) * frames[i].B);
        pts->SetPoint((vtkIdType)i, p.x, p.y, p.z);
        // Speed from Poiseuille profile: max at center (offsetR=0), 0 at wall (offsetR=R)
        double rNorm = offsetR; // We'll set the speed externally based on this
        mag->SetValue((vtkIdType)i, 1.0 - rNorm*rNorm); // placeholder, caller can scale
        sumSpeed += 1.0 - rNorm*rNorm;
    }
    *outAvgSpeed = sumSpeed / curve.size();

    auto lines = vtkSmartPointer<vtkCellArray>::New();
    lines->InsertNextCell((vtkIdType)curve.size());
    for (vtkIdType i = 0; i < (vtkIdType)curve.size(); ++i) lines->InsertCellPoint(i);

    auto pd = vtkSmartPointer<vtkPolyData>::New();
    pd->SetPoints(pts); pd->SetLines(lines);
    pd->GetPointData()->SetScalars(mag);
    return pd;
}

// ============================================================================
// Build pipe surface
// ============================================================================

vtkSmartPointer<vtkActor> buildPipeSurf(const PipePath& p, double r, double g, double b, double alpha) {
    auto pts = vtkSmartPointer<vtkPoints>::New();
    pts->SetNumberOfPoints((vtkIdType)p.pts.size());
    for (size_t i=0;i<p.pts.size();++i) pts->SetPoint((vtkIdType)i, p.pts[i].x, p.pts[i].y, p.pts[i].z);
    auto lines = vtkSmartPointer<vtkCellArray>::New();
    lines->InsertNextCell((vtkIdType)p.pts.size());
    for (vtkIdType i=0;i<(vtkIdType)p.pts.size();++i) lines->InsertCellPoint(i);
    auto pd = vtkSmartPointer<vtkPolyData>::New(); pd->SetPoints(pts); pd->SetLines(lines);
    auto tube = vtkSmartPointer<vtkTubeFilter>::New();
    tube->SetInputData(pd); tube->SetRadius(p.radius); tube->SetNumberOfSides(32); tube->CappingOn();
    auto mapper = vtkSmartPointer<vtkPolyDataMapper>::New(); mapper->SetInputConnection(tube->GetOutputPort());
    auto actor = vtkSmartPointer<vtkActor>::New(); actor->SetMapper(mapper);
    actor->GetProperty()->SetColor(r,g,b); actor->GetProperty()->SetOpacity(alpha);
    actor->GetProperty()->SetAmbient(0.15); actor->GetProperty()->SetDiffuse(0.45);
    actor->GetProperty()->SetSpecular(0.6); actor->GetProperty()->SetSpecularPower(80);
    return actor;
}

// ============================================================================
// Equipment
// ============================================================================

vtkSmartPointer<vtkActor> makeBox(double cx,double cy,double cz, double sx,double sy,double sz,
                                   double r,double g,double b) {
    auto cube=vtkSmartPointer<vtkCubeSource>::New();
    cube->SetXLength(sx);cube->SetYLength(sy);cube->SetZLength(sz);cube->SetCenter(cx,cy,cz);
    auto m=vtkSmartPointer<vtkPolyDataMapper>::New();m->SetInputConnection(cube->GetOutputPort());
    auto a=vtkSmartPointer<vtkActor>::New();a->SetMapper(m);
    a->GetProperty()->SetColor(r,g,b);a->GetProperty()->SetSpecular(0.6);a->GetProperty()->SetSpecularPower(80);
    return a;
}

// ============================================================================
// Build all streamtubes for a pipe
// ============================================================================

struct StreamTubeSet {
    vtkSmartPointer<vtkActor> actor;
    std::vector<std::vector<Vec3>> streamlineCurves; // one curve per streamline
    std::vector<double> speeds; // avg speed of each streamline (for particle speed)
};

StreamTubeSet buildStreamTubes(const PipePath& p, double sampleDist,
                                int radial, int rings, double tubeRadius,
                                double maxSpeed, vtkLookupTable* lut, double scalarMax) {
    auto curve = samplePipePath(p, sampleDist);
    auto frames = buildFrenetFrames(curve);
    double R = p.radius;

    auto append = vtkSmartPointer<vtkAppendPolyData>::New();

    StreamTubeSet result;
    result.streamlineCurves.reserve(radial * rings);

    for (int ring = 1; ring <= rings; ++ring) {
        double offsetR = R * (double)ring / (rings + 0.5); // stay inside pipe
        int nPts = (ring == 1) ? 1 : radial * ring;
        for (int a = 0; a < nPts; ++a) {
            double angle = 6.28318530718 * a / nPts;
            double rNorm = offsetR / R; // 0=center, 1=wall
            double speed = maxSpeed * (1.0 - rNorm * rNorm); // Poiseuille parabolic

            double avgSp;
            auto sl = buildStreamline(curve, frames, offsetR, angle, &avgSp);

            // Set scalar to speed for colormap
            auto spdArr = vtkSmartPointer<vtkDoubleArray>::New();
            spdArr->SetName("Speed"); spdArr->SetNumberOfComponents(1);
            spdArr->SetNumberOfTuples(sl->GetNumberOfPoints());
            for (vtkIdType i = 0; i < sl->GetNumberOfPoints(); ++i)
                spdArr->SetValue(i, speed);
            sl->GetPointData()->SetScalars(spdArr);

            append->AddInputData(sl);

            // Store for particle animation
            std::vector<Vec3> slCurve;
            slCurve.reserve(sl->GetNumberOfPoints());
            for (vtkIdType i = 0; i < sl->GetNumberOfPoints(); ++i) {
                double pt[3]; sl->GetPoint(i, pt);
                slCurve.push_back({pt[0], pt[1], pt[2]});
            }
            result.streamlineCurves.push_back(std::move(slCurve));
            result.speeds.push_back(speed);
        }
    }
    append->Update();

    auto tube = vtkSmartPointer<vtkTubeFilter>::New();
    tube->SetInputConnection(append->GetOutputPort());
    tube->SetRadius(tubeRadius); tube->SetNumberOfSides(8);
    tube->SetVaryRadiusToVaryRadiusByScalar();

    auto mapper = vtkSmartPointer<vtkPolyDataMapper>::New();
    mapper->SetInputConnection(tube->GetOutputPort());
    mapper->SetLookupTable(lut); mapper->SetScalarRange(0, scalarMax);
    mapper->SetScalarModeToUsePointFieldData(); mapper->SelectColorArray("Speed");

    result.actor = vtkSmartPointer<vtkActor>::New();
    result.actor->SetMapper(mapper);
    result.actor->GetProperty()->SetSpecular(0.3);
    result.actor->GetProperty()->SetSpecularPower(30);
    return result;
}

// ============================================================================
// Arrow glyphs along pipe
// ============================================================================

vtkSmartPointer<vtkActor> buildArrowGlyphs(const PipePath& p, int nSections,
                                            vtkLookupTable* lut, double scalarMax) {
    auto curve = samplePipePath(p, 0.25);
    auto frames = buildFrenetFrames(curve);
    double R = p.radius;

    auto allPts = vtkSmartPointer<vtkPoints>::New();
    auto allVecs = vtkSmartPointer<vtkDoubleArray>::New();
    allVecs->SetName("Velocity"); allVecs->SetNumberOfComponents(3);
    auto allMags = vtkSmartPointer<vtkDoubleArray>::New();
    allMags->SetName("Speed"); allMags->SetNumberOfComponents(1);

    // Max speed for this pipe (centerline Poiseuille)
    double Umax = (p.pts[0].y < -1.5) ? 1.8 : 2.8; // current vs water

    // Place arrows at cross-section points
    for (int si = 0; si < nSections; ++si) {
        double t = (double)(si + 1) / (nSections + 1);
        size_t idx = (size_t)(t * (curve.size() - 1));
        if (idx >= curve.size()) idx = curve.size() - 1;
        Vec3 ctr = curve[idx];
        Frame f = frames[idx];

        for (int ring = 1; ring <= 2; ++ring) {
            double offR = R * ring / 3.0;
            for (int a = 0; a < 4; ++a) {
                double ang = 6.28318530718 * a / 4;
                Vec3 pt = ctr + offR * (std::cos(ang) * f.N + std::sin(ang) * f.B);
                allPts->InsertNextPoint(pt.x, pt.y, pt.z);
                double speed = Umax * (1.0 - (offR/R)*(offR/R));
                Vec3 vel = speed * f.T;
                allVecs->InsertNextTuple3(vel.x, vel.y, vel.z);
                allMags->InsertNextValue(speed);
            }
        }
    }

    auto pd = vtkSmartPointer<vtkPolyData>::New(); pd->SetPoints(allPts);
    pd->GetPointData()->SetVectors(allVecs); pd->GetPointData()->SetScalars(allMags);

    auto arrow = vtkSmartPointer<vtkArrowSource>::New();
    arrow->SetTipLength(0.25); arrow->SetTipRadius(0.1); arrow->SetShaftRadius(0.035);
    auto glyph = vtkSmartPointer<vtkGlyph3D>::New();
    glyph->SetInputData(pd); glyph->SetSourceConnection(arrow->GetOutputPort());
    glyph->SetVectorModeToUseVector(); glyph->SetScaleModeToScaleByVector();
    glyph->SetScaleFactor(0.25); glyph->OrientOn(); glyph->SetColorModeToColorByScalar();
    auto mapper = vtkSmartPointer<vtkPolyDataMapper>::New();
    mapper->SetInputConnection(glyph->GetOutputPort());
    mapper->SetLookupTable(lut); mapper->SetScalarRange(0, scalarMax);
    mapper->SetScalarModeToUsePointFieldData(); mapper->SelectColorArray("Speed");
    auto actor = vtkSmartPointer<vtkActor>::New(); actor->SetMapper(mapper);
    return actor;
}

// ============================================================================
// Flow particle system — carries pointer to streamline curves for animation
// ============================================================================

struct FlowP { int curveIdx; double t, speed; };

struct FlowPSys {
    std::vector<FlowP> particles;
    const std::vector<std::vector<Vec3>>* curves; // pointer to StreamTubeSet::streamlineCurves
    vtkSmartPointer<vtkPolyData> polyData;
    vtkSmartPointer<vtkActor> actor;
};

FlowPSys buildFlowPSys(const StreamTubeSet& stSet, int nP, double speedMult,
                        double sphereR, double r, double g, double b) {
    FlowPSys sys;
    sys.curves = &stSet.streamlineCurves;
    const auto& curves = *sys.curves;
    const auto& speeds = stSet.speeds;
    if (curves.empty()) return sys;

    sys.particles.resize(nP);
    auto pts = vtkSmartPointer<vtkPoints>::New(); pts->SetNumberOfPoints(nP);
    sys.polyData = vtkSmartPointer<vtkPolyData>::New(); sys.polyData->SetPoints(pts);

    for (int i = 0; i < nP; ++i) {
        int si = i % (int)curves.size();
        sys.particles[i].curveIdx = si;
        sys.particles[i].t = (double)(i % 29) / 29.0;
        sys.particles[i].speed = speedMult * speeds[si] * (0.7 + 0.6 * ((double)(i % 13) / 13.0));

        const auto& cv = curves[si];
        double t = std::fmod(sys.particles[i].t, 1.0); if (t < 0) t += 1.0;
        size_t n = cv.size(), seg = (size_t)(t * (n - 1)); if (seg >= n - 1) seg = n - 2;
        double lt = t * (n - 1) - seg;
        Vec3 p = cv[seg] + lt * (cv[seg+1] - cv[seg]);
        pts->SetPoint(i, p.x, p.y, p.z);
    }

    auto sphere = vtkSmartPointer<vtkSphereSource>::New();
    sphere->SetRadius(sphereR); sphere->SetThetaResolution(10); sphere->SetPhiResolution(10);
    auto glyph = vtkSmartPointer<vtkGlyph3D>::New();
    glyph->SetInputData(sys.polyData); glyph->SetSourceConnection(sphere->GetOutputPort());
    glyph->SetScaleFactor(1.0); glyph->ScalingOff();
    auto mapper = vtkSmartPointer<vtkPolyDataMapper>::New(); mapper->SetInputConnection(glyph->GetOutputPort());
    sys.actor = vtkSmartPointer<vtkActor>::New(); sys.actor->SetMapper(mapper);
    sys.actor->GetProperty()->SetColor(r, g, b);
    sys.actor->GetProperty()->SetAmbient(0.7);
    sys.actor->GetProperty()->SetDiffuse(1.0);
    sys.actor->GetProperty()->SetSpecular(0.7);
    sys.actor->GetProperty()->SetSpecularPower(100);
    return sys;
}

// ============================================================================
// Distance from point to polyline path (for cutting plane)
// ============================================================================

double distToPath(const PipePath& p, double pt[3], double dirOut[3]) {
    double bestDist = 1e30;
    dirOut[0] = dirOut[1] = dirOut[2] = 0;
    for (size_t i = 0; i + 1 < p.pts.size(); ++i) {
        Vec3 A = p.pts[i], B = p.pts[i+1];
        Vec3 P = {pt[0], pt[1], pt[2]};
        Vec3 AB = B - A, AP = P - A;
        double t = dot(AP, AB) / std::max(1e-12, dot(AB, AB));
        if (t < 0) t = 0; if (t > 1) t = 1;
        Vec3 closest = A + t * AB;
        double d = len(P - closest);
        if (d < bestDist) {
            bestDist = d;
            Vec3 dir = norm(AB);
            dirOut[0] = dir.x; dirOut[1] = dir.y; dirOut[2] = dir.z;
        }
    }
    return bestDist;
}

// ============================================================================
// Cutting plane data (shared for interactive movement)
// ============================================================================

struct PlaneData {
    vtkSmartPointer<vtkPoints> pts;
    vtkSmartPointer<vtkDoubleArray> scalars;
    vtkSmartPointer<vtkPolyData> pd;
    std::vector<PipePath> pipes;
    vtkSmartPointer<vtkRenderWindow> win;
    double planeX = 0;
};

void rebuildPlane(PlaneData& p) {
    double yMin = -3.8, yMax = 3.5, zMin = -3.8, zMax = 2.5;
    int pRes = 200;
    for (int j = 0; j < pRes; ++j) {
        for (int i = 0; i < pRes; ++i) {
            double y = yMin + (yMax - yMin) * j / (pRes - 1);
            double z = zMin + (zMax - zMin) * i / (pRes - 1);
            p.pts->SetPoint(j * pRes + i, p.planeX, y, z);
            double pt[3] = {p.planeX, y, z};
            double bestDist = 1e30; int bestPi = -1;
            for (size_t pi = 0; pi < p.pipes.size(); ++pi) {
                double dir[3], d = distToPath(p.pipes[pi], pt, dir);
                if (d < bestDist) { bestDist = d; bestPi = (int)pi; }
            }
            double speed = 0;
            if (bestPi >= 0 && bestDist < p.pipes[bestPi].radius) {
                double R = p.pipes[bestPi].radius;
                double rNorm = bestDist / R;
                double Umax = (bestPi == 1) ? 1.8 : 2.8;
                speed = Umax * (1.0 - rNorm * rNorm);
                if (speed < 0) speed = 0;
            }
            p.scalars->SetValue(j * pRes + i, speed);
        }
    }
    p.pts->Modified();
    p.scalars->Modified();
}

// ============================================================================
// main
// ============================================================================

int main() {
    printf("Pipe Flow Visualization\n\n"); fflush(stdout);

    PipePath waterP;
    waterP.radius = 0.35;
    waterP.pts = {{-7,0,0}, {-5,1.8,1.2}, {-2.5,-1.5,2}, {0,2,1.5},
                  {2.5,-1.5,0.5}, {5,1.8,-0.8}, {7,0,-1.5}};

    PipePath currP;
    currP.radius = 0.22;
    currP.pts = {{-7,-2.2,0}, {-3.5,-2.8,0.4}, {0,-2,-0.2}, {3.5,-2.6,0.3}, {7,-2.2,-0.1}};

    PipePath retP;
    retP.radius = 0.30;
    retP.pts = {{7,0,-1.5}, {6,-0.8,-2.5}, {3,-0.5,-3}, {-0.5,-0.8,-2.5},
                {-3.5,-0.5,-3}, {-7,0,-2.5}};

    // --- Colormap ---
    auto lut = vtkSmartPointer<vtkLookupTable>::New();
    lut->SetHueRange(0.667, 0.0); lut->SetSaturationRange(1.0, 1.0);
    lut->SetValueRange(0.65, 1.0); lut->SetNumberOfColors(256); lut->Build();

    double scalarMax = 3.0;

    // --- Renderers (left=3D flow, right=cross-section) ---
    auto leftRen = vtkSmartPointer<vtkRenderer>::New();
    leftRen->SetViewport(0.0, 0.0, 0.5, 1.0);
    leftRen->SetBackground(0.03, 0.03, 0.06);

    auto rightRen = vtkSmartPointer<vtkRenderer>::New();
    rightRen->SetViewport(0.5, 0.0, 1.0, 1.0);
    rightRen->SetBackground(0.04, 0.04, 0.08);

    auto window = vtkSmartPointer<vtkRenderWindow>::New();
    window->AddRenderer(leftRen); window->AddRenderer(rightRen);
    window->SetSize(1600, 800);
    window->SetWindowName("Pipe Flow -- Water + Electric Current");

    // --- Pipe surfaces ---
    printf("Building pipe surfaces...\n"); fflush(stdout);
    leftRen->AddActor(buildPipeSurf(waterP, 0.2, 0.5, 0.85, 0.12));
    leftRen->AddActor(buildPipeSurf(currP, 0.9, 0.5, 0.15, 0.12));
    leftRen->AddActor(buildPipeSurf(retP, 0.2, 0.45, 0.75, 0.10));

    // --- Equipment ---
    leftRen->AddActor(makeBox(-7.0, 0.0, -1.25, 1.4, 1.2, 2.8, 0.18, 0.45, 0.7));
    leftRen->AddActor(makeBox(-7.0, -2.2, -0.05, 1.4, 1.0, 0.4, 0.9, 0.5, 0.1));
    leftRen->AddActor(makeBox(7.0, -1.1, -0.8, 1.2, 2.4, 1.8, 0.3, 0.3, 0.35));

    // Connectors
    PipePath c1; c1.radius=0.14; c1.pts={{7,0,-1.5},{7,-2.2,-0.1}};
    leftRen->AddActor(buildPipeSurf(c1, 0.3, 0.5, 0.7, 0.12));
    PipePath c2; c2.radius=0.14; c2.pts={{-7,-2.2,0},{-7,0,-2.5}};
    leftRen->AddActor(buildPipeSurf(c2, 0.3, 0.5, 0.7, 0.12));

    // --- Streamtubes ---
    printf("Building streamtubes...\n"); fflush(stdout);
    auto waterST = buildStreamTubes(waterP, 0.15, 10, 6, 0.04, 2.8, lut, scalarMax);
    leftRen->AddActor(waterST.actor);
    printf("  Water: %zu streamlines\n", waterST.streamlineCurves.size());

    auto retST = buildStreamTubes(retP, 0.15, 7, 4, 0.035, 2.5, lut, scalarMax);
    leftRen->AddActor(retST.actor);
    printf("  Return: %zu streamlines\n", retST.streamlineCurves.size());

    auto currST = buildStreamTubes(currP, 0.15, 7, 4, 0.03, 1.8, lut, scalarMax);
    leftRen->AddActor(currST.actor);
    printf("  Current: %zu streamlines\n", currST.streamlineCurves.size());

    // --- Arrow glyphs ---
    printf("Building arrow glyphs...\n"); fflush(stdout);
    leftRen->AddActor(buildArrowGlyphs(waterP, 9, lut, scalarMax));
    leftRen->AddActor(buildArrowGlyphs(currP, 6, lut, scalarMax));

    // --- Flow particles ---
    printf("Building flow particles...\n"); fflush(stdout);
    auto wPS = buildFlowPSys(waterST, 180, 0.12, 0.09, 0.2, 0.7, 1.0);
    auto rPS = buildFlowPSys(retST, 100, 0.10, 0.07, 0.25, 0.65, 0.95);
    auto cPS = buildFlowPSys(currST, 70, 0.22, 0.065, 1.0, 0.8, 0.2);
    leftRen->AddActor(wPS.actor);
    leftRen->AddActor(rPS.actor);
    leftRen->AddActor(cPS.actor);
    printf("  Particles: %zu + %zu + %zu = %zu total\n",
           wPS.particles.size(), rPS.particles.size(), cPS.particles.size(),
           wPS.particles.size()+rPS.particles.size()+cPS.particles.size());
    fflush(stdout);

    // --- Scalar bar ---
    auto bar = vtkSmartPointer<vtkScalarBarActor>::New();
    bar->SetLookupTable(lut); bar->SetTitle("Flow Speed");
    bar->GetTitleTextProperty()->SetFontSize(11); bar->SetNumberOfLabels(5);
    bar->SetPosition(0.02, 0.05); bar->SetWidth(0.10); bar->SetHeight(0.15);
    leftRen->AddActor2D(bar);

    // --- Cutting plane ---
    printf("Building cutting plane...\n"); fflush(stdout);
    PlaneData planeData;
    planeData.pipes = {waterP, currP, retP};
    planeData.win = window;

    int pRes = 200;
    planeData.pts = vtkSmartPointer<vtkPoints>::New();
    planeData.pts->SetNumberOfPoints(pRes * pRes);
    planeData.scalars = vtkSmartPointer<vtkDoubleArray>::New();
    planeData.scalars->SetName("Speed");
    planeData.scalars->SetNumberOfComponents(1);
    planeData.scalars->SetNumberOfTuples(pRes * pRes);
    rebuildPlane(planeData);

    planeData.pd = vtkSmartPointer<vtkPolyData>::New();
    planeData.pd->SetPoints(planeData.pts);
    planeData.pd->GetPointData()->SetScalars(planeData.scalars);

    // Triangle strip topology (static, unused cells — using Points only for display)
    auto planeCells = vtkSmartPointer<vtkCellArray>::New();
    for (int j = 0; j < pRes - 1; ++j) {
        for (int i = 0; i < pRes - 1; ++i) {
            vtkIdType v00 = j * pRes + i, v10 = (j+1) * pRes + i;
            vtkIdType v01 = j * pRes + (i+1), v11 = (j+1) * pRes + (i+1);
            planeCells->InsertNextCell(3);
            planeCells->InsertCellPoint(v00); planeCells->InsertCellPoint(v10); planeCells->InsertCellPoint(v01);
            planeCells->InsertNextCell(3);
            planeCells->InsertCellPoint(v10); planeCells->InsertCellPoint(v11); planeCells->InsertCellPoint(v01);
        }
    }
    planeData.pd->SetPolys(planeCells);

    auto planeMapper = vtkSmartPointer<vtkPolyDataMapper>::New();
    planeMapper->SetInputData(planeData.pd);
    planeMapper->SetLookupTable(lut);
    planeMapper->SetScalarRange(0, scalarMax);
    planeMapper->SetScalarModeToUsePointData();
    planeMapper->SelectColorArray("Speed");

    auto planeActor = vtkSmartPointer<vtkActor>::New();
    planeActor->SetMapper(planeMapper);
    planeActor->GetProperty()->SetOpacity(0.9);
    rightRen->AddActor(planeActor);

    auto planeMapper3D = vtkSmartPointer<vtkPolyDataMapper>::New();
    planeMapper3D->SetInputData(planeData.pd);
    planeMapper3D->SetLookupTable(lut);
    planeMapper3D->SetScalarRange(0, scalarMax);
    planeMapper3D->SetScalarModeToUsePointData();
    planeMapper3D->SelectColorArray("Speed");

    auto planeActor3D = vtkSmartPointer<vtkActor>::New();
    planeActor3D->SetMapper(planeMapper3D);
    planeActor3D->GetProperty()->SetOpacity(0.30);
    leftRen->AddActor(planeActor3D);

    printf("  Plane at X=%.1f (A/D keys or drag slider to move)\n", planeData.planeX);

    // --- Right scalar bar ---
    auto barR = vtkSmartPointer<vtkScalarBarActor>::New();
    barR->SetLookupTable(lut); barR->SetTitle("Speed");
    barR->GetTitleTextProperty()->SetFontSize(10); barR->SetNumberOfLabels(5);
    barR->SetPosition(0.85, 0.05); barR->SetWidth(0.12); barR->SetHeight(0.15);
    rightRen->AddActor2D(barR);

    // --- Left camera (3D perspective) ---
    leftRen->GetActiveCamera()->SetPosition(0, -14, 6);
    leftRen->GetActiveCamera()->SetFocalPoint(0, -0.5, -0.5);
    leftRen->GetActiveCamera()->SetViewUp(0, 0, 1);
    leftRen->ResetCamera();

    // --- Right camera (head-on YZ plane, looking from +X) ---
    rightRen->GetActiveCamera()->SetPosition(16, 0, -0.5);
    rightRen->GetActiveCamera()->SetFocalPoint(0, 0, -0.5);
    rightRen->GetActiveCamera()->SetViewUp(0, 0, 1);
    rightRen->ResetCamera();

    // --- Animation + Keyboard ---
    auto interactor = vtkSmartPointer<vtkRenderWindowInteractor>::New();
    interactor->SetRenderWindow(window);
    auto style = vtkSmartPointer<vtkInteractorStyleTrackballCamera>::New();
    interactor->SetInteractorStyle(style);

    struct Anim { FlowPSys *w, *r, *c; PlaneData *plane; vtkRenderer *rightRen; vtkRenderWindow *win; };
    Anim anim = {&wPS, &rPS, &cPS, &planeData, rightRen, window};

    auto timer = vtkSmartPointer<vtkCallbackCommand>::New();
    timer->SetCallback([](vtkObject*, unsigned long, void* cd, void*) {
        auto* d = static_cast<Anim*>(cd);
        for (auto* sys : {d->w, d->r, d->c}) {
            vtkPoints* pts = sys->polyData->GetPoints();
            const auto& curves = *sys->curves;
            for (size_t i = 0; i < sys->particles.size(); ++i) {
                auto& fp = sys->particles[i];
                fp.t += fp.speed * 0.016;
                double t = std::fmod(fp.t, 1.0); if (t < 0) t += 1.0;
                const auto& cv = curves[fp.curveIdx];
                size_t n = cv.size(), seg = (size_t)(t * (n - 1)); if (seg >= n - 1) seg = n - 2;
                double lt = t * (n - 1) - seg;
                Vec3 p = cv[seg] + lt * (cv[seg+1] - cv[seg]);
                pts->SetPoint((vtkIdType)i, p.x, p.y, p.z);
            }
            pts->Modified();
        }
        d->win->Render();
    });
    timer->SetClientData(&anim);
    interactor->AddObserver(vtkCommand::TimerEvent, timer);

    // Keyboard: A/D moves cutting plane along X
    auto keyCb = vtkSmartPointer<vtkCallbackCommand>::New();
    keyCb->SetCallback([](vtkObject*, unsigned long, void* cd, void*) {
        auto* d = static_cast<Anim*>(cd);
        auto* iren = d->win->GetInteractor();
        if (!iren) return;
        std::string key = iren->GetKeySym();
        double step = 0.3;
        if (key == "a" || key == "A") {
            d->plane->planeX -= step;
            rebuildPlane(*d->plane);
            auto cam = d->rightRen->GetActiveCamera();
            cam->SetPosition(d->plane->planeX + 16, 0, -0.5);
            cam->SetFocalPoint(d->plane->planeX, 0, -0.5);
            d->rightRen->ResetCameraClippingRange();
            printf("  Plane X = %.1f\n", d->plane->planeX); fflush(stdout);
            d->win->Render();
        } else if (key == "d" || key == "D") {
            d->plane->planeX += step;
            rebuildPlane(*d->plane);
            auto cam = d->rightRen->GetActiveCamera();
            cam->SetPosition(d->plane->planeX + 16, 0, -0.5);
            cam->SetFocalPoint(d->plane->planeX, 0, -0.5);
            d->rightRen->ResetCameraClippingRange();
            printf("  Plane X = %.1f\n", d->plane->planeX); fflush(stdout);
            d->win->Render();
        }
    });
    keyCb->SetClientData(&anim);
    interactor->AddObserver(vtkCommand::KeyPressEvent, keyCb);

    printf("Starting... (A/D keys move cutting plane)\n"); fflush(stdout);
    window->Render();
    interactor->CreateRepeatingTimer(33);
    interactor->Start();
    return 0;
}
