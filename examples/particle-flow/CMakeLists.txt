cmake_minimum_required(VERSION 3.16)
project(ParticleFlowDemo LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(VTK REQUIRED COMPONENTS
    CommonCore CommonDataModel
    FiltersCore FiltersFlowPaths FiltersSources FiltersGeneral
    RenderingAnnotation RenderingCore RenderingOpenGL2
    InteractionStyle
)
include(${VTK_USE_FILE})

add_executable(particle-flow main.cpp)
target_link_libraries(particle-flow PRIVATE
    VTK::CommonCore VTK::CommonDataModel
    VTK::FiltersCore VTK::FiltersFlowPaths VTK::FiltersSources VTK::FiltersGeneral
    VTK::RenderingAnnotation VTK::RenderingCore VTK::RenderingOpenGL2
    VTK::InteractionStyle
)
