cmake_minimum_required(VERSION 3.16)
project(CsvPipeViewer LANGUAGES CXX)

find_package(VTK 9.4 REQUIRED COMPONENTS
    CommonCore CommonDataModel FiltersCore
    RenderingCore RenderingOpenGL2 RenderingFreeType RenderingAnnotation
    InteractionStyle IOImage
)
if(VTK_VERSION VERSION_GREATER_EQUAL "9.5")
    message(FATAL_ERROR "This demo is verified with VTK 9.4.x; found ${VTK_VERSION}.")
endif()

add_executable(csv-pipe-viewer main.cpp Dataset.cpp)
target_compile_features(csv-pipe-viewer PRIVATE cxx_std_17)
set_target_properties(csv-pipe-viewer PROPERTIES
    CXX_EXTENSIONS OFF
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin/$<CONFIG>"
)
if(MSVC)
    target_compile_options(csv-pipe-viewer PRIVATE /utf-8 /W4)
endif()
target_link_libraries(csv-pipe-viewer PRIVATE ${VTK_LIBRARIES})
vtk_module_autoinit(TARGETS csv-pipe-viewer MODULES ${VTK_LIBRARIES})

set(csv_files)
foreach(name IN ITEMS metadata centerline inner_points outer_points triangles)
    set(csv_path "${CMAKE_CURRENT_SOURCE_DIR}/../data/${name}.csv")
    if(NOT EXISTS "${csv_path}")
        message(FATAL_ERROR "Missing CSV: ${csv_path}. Keep cpp/ and data/ next to each other.")
    endif()
    list(APPEND csv_files "${csv_path}")
endforeach()
add_custom_target(csv-pipe-data
    COMMAND "${CMAKE_COMMAND}" -E make_directory "${CMAKE_BINARY_DIR}/bin/$<CONFIG>/data"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different ${csv_files} "${CMAKE_BINARY_DIR}/bin/$<CONFIG>/data"
    COMMENT "Copy the five demo CSV files next to the executable"
    VERBATIM
)
add_dependencies(csv-pipe-viewer csv-pipe-data)

if(WIN32)
    file(GENERATE
        OUTPUT "${CMAKE_BINARY_DIR}/Run-CSV-Pipe-$<CONFIG>.cmd"
        CONTENT "@echo off\nsetlocal\nif not exist \"$<TARGET_FILE:csv-pipe-viewer>\" (\n  echo Demo executable missing. Build this configuration first.\n  pause\n  exit /b 2\n)\nif not exist \"$<TARGET_FILE:VTK::CommonCore>\" (\n  echo VTK runtime missing. Reconfigure with a valid VTK_DIR.\n  pause\n  exit /b 3\n)\ncd /d \"$<TARGET_FILE_DIR:csv-pipe-viewer>\"\nset \"PATH=$<SHELL_PATH:$<TARGET_FILE_DIR:VTK::CommonCore>>;%PATH%\"\n\"$<TARGET_FILE:csv-pipe-viewer>\" %*\nset \"demo_exit=%ERRORLEVEL%\"\nif not \"%demo_exit%\"==\"0\" pause\nexit /b %demo_exit%\n"
    )
endif()
