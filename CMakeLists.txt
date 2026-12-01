cmake_minimum_required(VERSION 3.16)
project(PipeNetworkDemos LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")

if(MSVC)
    add_compile_options("$<$<COMPILE_LANGUAGE:CXX>:/utf-8>")
endif()

find_package(VTK 9.4 REQUIRED COMPONENTS
    CommonCore CommonDataModel
    FiltersCore FiltersFlowPaths FiltersSources FiltersGeneral
    RenderingAnnotation RenderingCore RenderingOpenGL2
    InteractionStyle
)
if(VTK_VERSION VERSION_GREATER_EQUAL "9.5")
    message(FATAL_ERROR "This extracted project requires VTK 9.4.x; found ${VTK_VERSION}.")
endif()

# The extracted subprojects remain byte-for-byte copies of their source files.
add_subdirectory(examples/pipe-flow)
add_subdirectory(examples/particle-flow)

# Keep the SDK external. Launchers affect PATH only in their child process.
if(WIN32)
    foreach(demo IN ITEMS pipe-flow particle-flow)
        file(GENERATE
            OUTPUT "${CMAKE_BINARY_DIR}/Run-${demo}-$<CONFIG>.cmd"
            CONTENT "@echo off\nsetlocal\nif not exist \"$<TARGET_FILE:${demo}>\" (\n  echo Demo executable missing. Build the selected configuration first.\n  pause\n  exit /b 2\n)\nif not exist \"$<TARGET_FILE:VTK::CommonCore>\" (\n  echo VTK runtime missing. Reconfigure with a valid VTK_DIR.\n  pause\n  exit /b 3\n)\nset \"PATH=$<SHELL_PATH:$<TARGET_FILE_DIR:VTK::CommonCore>>;%PATH%\"\n\"$<TARGET_FILE:${demo}>\"\nset \"demo_exit=%ERRORLEVEL%\"\nif not \"%demo_exit%\"==\"0\" pause\nexit /b %demo_exit%\n"
        )
    endforeach()
endif()
