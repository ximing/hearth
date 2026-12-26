cmake_minimum_required(VERSION 3.16)
project(Hearth LANGUAGES CXX)
add_library(hearth SHARED Bridge.cpp Mic.cpp Pcm.cpp Export.cpp)
target_compile_features(hearth PRIVATE cxx_std_17)
target_compile_options(hearth PRIVATE -Wall -Wextra -fexceptions)
target_link_libraries(hearth PRIVATE libace_napi.z.so libohaudio.so libz.so
    libnative_media_acodec.so libnative_media_core.so libnative_media_codecbase.so
    libnative_media_avmuxer.so libnative_media_avsource.so libnative_media_avdemuxer.so)
