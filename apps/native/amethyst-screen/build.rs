fn main() {
    let pw = pkg_config::Config::new()
        .probe("libpipewire-0.3")
        .expect("libpipewire-0.3 is required");
    let avcodec = pkg_config::Config::new()
        .probe("libavcodec")
        .expect("libavcodec headers are required");
    let avutil = pkg_config::Config::new()
        .probe("libavutil")
        .expect("libavutil headers are required");
    let swscale = pkg_config::Config::new()
        .probe("libswscale")
        .expect("libswscale is required");

    let mut build = cc::Build::new();
    build
        .cpp(true)
        .std("c++17")
        .file("cpp/video_codec.cpp")
        .file("cpp/pw_capture.cpp")
        .include("cpp");

    for inc in pw
        .include_paths
        .iter()
        .chain(&avcodec.include_paths)
        .chain(&avutil.include_paths)
        .chain(&swscale.include_paths)
    {
        build.include(inc);
    }

    build.compile("amethyst_screen_native");

    println!("cargo:rustc-link-lib=dl");
    println!("cargo:rerun-if-changed=cpp/video_codec.h");
    println!("cargo:rerun-if-changed=cpp/video_codec.cpp");
    println!("cargo:rerun-if-changed=cpp/pw_capture.h");
    println!("cargo:rerun-if-changed=cpp/pw_capture.cpp");
}

