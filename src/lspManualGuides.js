'use strict';
/**
 * Installation guidance for manual/system LSP servers (Marina own data).
 * Commands are suggestions for common setups; users can install via any method
 * and point Marina at the resulting binary via PATH or adapters.lsp.servers.<id>.
 */
const MANUAL_GUIDES = {
  dart: {
    summary: 'Install the Flutter or Dart SDK; Marina uses `dart language-server --protocol=lsp`.',
    windows: ['winget install Google.Flutter', 'dart --version'],
    macos: ['brew install --cask flutter', 'dart --version'],
    linux: ['sudo snap install flutter --classic', 'dart --version'],
    notes: ['If `dart` is not on PATH, add the SDK bin folder or set adapters.lsp.servers.dart.command to the full dart path.'],
    links: ['https://docs.flutter.dev/get-started/install'],
  },
  terraform: {
    summary: 'Install HashiCorp terraform-ls and ensure `terraform-ls` is on PATH.',
    windows: ['scoop install terraform-ls', 'terraform-ls version'],
    macos: ['brew install hashicorp/tap/terraform-ls', 'terraform-ls version'],
    linux: ['Download the terraform-ls release zip from releases.hashicorp.com, extract, then copy terraform-ls to /usr/local/bin', 'terraform-ls version'],
    notes: ['Marina launches `terraform-ls serve`.'],
    links: ['https://github.com/hashicorp/terraform-ls/releases'],
  },
  c: {
    summary: 'Install clangd (LLVM) and ensure `clangd` is on PATH. Also used for CUDA/OpenCL recipes.',
    windows: ['winget install LLVM.LLVM', 'clangd --version'],
    macos: ['brew install llvm', 'clangd --version'],
    linux: ['sudo apt-get install clangd', 'clangd --version'],
    notes: ['Add LLVM bin to PATH if needed. Add a compile_commands.json (or CMake) for best project indexing.'],
    links: ['https://clangd.llvm.org/installation'],
  },
  kotlin: {
    summary: 'Install kotlin-language-server and put its launcher on PATH.',
    windows: ['Download the kotlin-language-server release zip from GitHub, extract, and add its bin folder (with kotlin-language-server.bat) to PATH'],
    macos: ['Download the kotlin-language-server release zip from GitHub, extract, and add its bin folder to PATH'],
    linux: ['Download the kotlin-language-server release zip from GitHub, extract, and add its bin folder to PATH'],
    notes: ['Requires JDK 11+ on PATH. Verify with `kotlin-language-server --version` if supported.'],
    links: ['https://github.com/fwcd/kotlin-language-server/releases'],
  },
  swift: {
    summary: 'Install a Swift toolchain including sourcekit-lsp; support on Windows is limited.',
    windows: ['winget install Swift.Toolchain', 'sourcekit-lsp --help'],
    macos: ['xcode-select --install', 'xcrun sourcekit-lsp --help'],
    linux: ['Install the official Swift toolchain for your distro; sourcekit-lsp is included', 'sourcekit-lsp --help'],
    notes: ['If sourcekit-lsp is in a non-PATH toolchain location, set adapters.lsp.servers.swift.command.'],
    links: ['https://www.swift.org/install/'],
  },
  java: {
    summary: 'Install JDK 17+ and Eclipse JDT Language Server (`jdtls`).',
    windows: ['winget install EclipseAdoptium.Temurin.21.JDK', 'Download Eclipse JDTLS from eclipse.org/jdtls and create a jdtls launcher on PATH'],
    macos: ['brew install openjdk@21', 'Download Eclipse JDTLS from eclipse.org/jdtls and put a jdtls launcher on PATH'],
    linux: ['sudo apt-get install openjdk-21-jdk', 'Download Eclipse JDTLS from eclipse.org/jdtls and put a jdtls launcher on PATH'],
    notes: ['Marina launches `jdtls`; if you keep the jar in a custom path, set adapters.lsp.servers.java.command and args.'],
    links: ['https://github.com/eclipse-jdtls/eclipse.jdt.ls'],
  },
  php: {
    summary: 'Install phpactor via Composer and ensure `phpactor` is on PATH.',
    windows: ['composer global require phpactor/phpactor', 'phpactor --version'],
    macos: ['composer global require phpactor/phpactor', 'phpactor --version'],
    linux: ['composer global require phpactor/phpactor', 'phpactor --version'],
    notes: ['Ensure Composer global bin dir is on PATH. Marina launches `phpactor language-server`.'],
    links: ['https://phpactor.readthedocs.io/en/master/usage/standalone.html'],
  },
  lua: {
    summary: 'Install the LuaLS (lua-language-server) release binary on PATH.',
    windows: ['Download the lua-language-server release from GitHub, extract, and add bin/lua-language-server.exe (or wrapper) to PATH'],
    macos: ['brew install lua-language-server', 'lua-language-server --version'],
    linux: ['Download the lua-language-server release from GitHub, extract, and put lua-language-server on PATH'],
    notes: [],
    links: ['https://github.com/LuaLS/lua-language-server/releases'],
  },
  luau: {
    summary: 'Install luau-lsp and put it on PATH.',
    windows: ['Download the luau-lsp release from GitHub and add luau-lsp.exe to PATH'],
    macos: ['Download the luau-lsp release from GitHub and put luau-lsp on PATH'],
    linux: ['Download the luau-lsp release from GitHub and put luau-lsp on PATH'],
    notes: ['Marina launches `luau-lsp lsp`.'],
    links: ['https://github.com/JohnnyMorganz/luau-lsp/releases'],
  },
  elixir: {
    summary: 'Install ElixirLS and configure its language server command.',
    windows: ['Install ElixirLS from elixir-ls releases or the VS Code extension; ensure Elixir + Erlang are on PATH', 'Point adapters.lsp.servers.elixir.command at language_server.bat'],
    macos: ['git clone https://github.com/elixir-lsp/elixir-ls.git && cd elixir-ls && mix deps.get && mix compile && mix elixir_ls.release -o release'],
    linux: ['git clone https://github.com/elixir-lsp/elixir-ls.git && cd elixir-ls && mix deps.get && mix compile && mix elixir_ls.release -o release'],
    notes: ['Set adapters.lsp.servers.elixir.command/args to your language_server.sh/bat if the launcher is not named elixir-ls.'],
    links: ['https://github.com/elixir-lsp/elixir-ls'],
  },
  clojure: {
    summary: 'Install clojure-lsp native binary and put it on PATH.',
    windows: ['Download clojure-lsp-native-windows-amd64.zip from GitHub releases, extract clojure-lsp.exe, and add it to PATH'],
    macos: ['brew install clojure-lsp/brew/clojure-lsp-native', 'clojure-lsp --version'],
    linux: ['Download clojure-lsp-native-linux-amd64.zip from GitHub releases, extract clojure-lsp, and put it on PATH'],
    notes: ['Marina launches `clojure-lsp listen`.'],
    links: ['https://github.com/clojure-lsp/clojure-lsp/releases'],
  },
  scala: {
    summary: 'Install Metals via Coursier and put `metals` on PATH.',
    windows: ['Download Coursier (cs.exe), then run: cs install metals', 'Add the Coursier bin directory to PATH'],
    macos: ['brew install coursier/formulas/coursier && cs install metals'],
    linux: ['curl -fL https://github.com/coursier/coursier/releases/latest/download/cs-x86_64-pc-linux.gz | gzip -d > cs && chmod +x cs && ./cs setup && ./cs install metals'],
    notes: ['Metals also needs a JDK on PATH.'],
    links: ['https://scalameta.org/metals/docs/editors/new-editor/'],
  },
  haskell: {
    summary: 'Install haskell-language-server via ghcup.',
    windows: ['Install ghcup from haskell.org/ghcup, then run: ghcup install hls'],
    macos: ['brew install ghcup && ghcup install hls'],
    linux: ['Install ghcup from haskell.org/ghcup, then run: ghcup install hls'],
    notes: ['Marina launches `haskell-language-server-wrapper --lsp`; ensure GHCup bin dir is on PATH.'],
    links: ['https://www.haskell.org/ghcup/'],
  },
  nix: {
    summary: 'Install nixd (Nix language server) and ensure it is on PATH.',
    windows: ['Use WSL/NixOS environment; install nixd from nixpkgs (nix profile install nixpkgs#nixd)'],
    macos: ['nix profile install nixpkgs#nixd', 'nixd --version'],
    linux: ['nix profile install nixpkgs#nixd', 'nixd --version'],
    notes: ['Nix itself usually runs on Linux/macOS/WSL.'],
    links: ['https://github.com/nix-community/nixd'],
  },
  zig: {
    summary: 'Install zls matching your installed Zig version.',
    windows: ['Download the matching zls release from GitHub and add zls.exe to PATH'],
    macos: ['brew install zls', 'zls --version'],
    linux: ['Download the matching zls release from GitHub and put zls on PATH'],
    notes: ['Keep zls and zig versions compatible.'],
    links: ['https://github.com/zigtools/zls/releases'],
  },
  ocaml: {
    summary: 'Install ocaml-lsp-server via opam.',
    windows: ['Use WSL/opam: opam install ocaml-lsp-server', 'ocamllsp --version'],
    macos: ['opam install ocaml-lsp-server', 'ocamllsp --version'],
    linux: ['opam install ocaml-lsp-server', 'ocamllsp --version'],
    notes: ['Ensure opam bin dir is on PATH.'],
    links: ['https://github.com/ocaml/ocaml-lsp'],
  },
  erlang: {
    summary: 'Install erlang_ls and put it on PATH.',
    windows: ['Download/build erlang_ls from GitHub and add erlang_ls to PATH'],
    macos: ['Download/build erlang_ls from GitHub and add erlang_ls to PATH'],
    linux: ['Download/build erlang_ls from GitHub and add erlang_ls to PATH'],
    notes: ['Requires Erlang/OTP on PATH.'],
    links: ['https://github.com/erlang-ls/erlang_ls'],
  },
  gleam: {
    summary: 'Install the Gleam toolchain; Marina launches `gleam lsp`.',
    windows: ['winget install Gleam.Gleam', 'gleam --version'],
    macos: ['brew install gleam', 'gleam --version'],
    linux: ['Download the Gleam release from GitHub and put gleam on PATH', 'gleam --version'],
    notes: [],
    links: ['https://gleam.run/getting-started/installing/'],
  },
  crystal: {
    summary: 'Install a Crystal language server (scry) built for your Crystal version.',
    windows: ['Crystal/scry support on Windows is limited; use WSL and install scry on PATH'],
    macos: ['Build/install scry from GitHub releases and put scry on PATH'],
    linux: ['Build/install scry from GitHub releases and put scry on PATH'],
    notes: ['Requires Crystal compiler on PATH.'],
    links: ['https://github.com/crystal-lang-tools/scry'],
  },
  ada: {
    summary: 'Install AdaCore Ada Language Server and put `ada_language_server` on PATH.',
    windows: ['Download Ada Language Server from GitHub releases and add ada_language_server.exe to PATH'],
    macos: ['Download Ada Language Server from GitHub releases and add ada_language_server to PATH'],
    linux: ['Download Ada Language Server from GitHub releases and add ada_language_server to PATH'],
    notes: [],
    links: ['https://github.com/AdaCore/ada_language_server/releases'],
  },
  pascal: {
    summary: 'Install pasls (Pascal language server) and put it on PATH.',
    windows: ['Download pasls from GitHub releases and add pasls.exe to PATH'],
    macos: ['Download pasls from GitHub releases and add pasls to PATH'],
    linux: ['Download pasls from GitHub releases and add pasls to PATH'],
    notes: [],
    links: ['https://github.com/BeRo1985/pasls'],
  },
  groovy: {
    summary: 'Install groovy-language-server (jar launcher) and put `groovy-language-server` on PATH.',
    windows: ['Download groovy-language-server release jar, create a groovy-language-server.cmd wrapper calling java -jar, and add it to PATH'],
    macos: ['Download groovy-language-server release jar, create a groovy-language-server wrapper script calling java -jar, and add it to PATH'],
    linux: ['Download groovy-language-server release jar, create a groovy-language-server wrapper script calling java -jar, and add it to PATH'],
    notes: ['Requires Java 11+ on PATH.'],
    links: ['https://github.com/palantir/groovy-language-server'],
  },
  haxe: {
    summary: 'Install haxe-language-server and put it on PATH.',
    windows: ['Install haxe-language-server via haxelib/npm or GitHub release and add launcher to PATH'],
    macos: ['Install haxe-language-server via haxelib/npm or GitHub release and add launcher to PATH'],
    linux: ['Install haxe-language-server via haxelib/npm or GitHub release and add launcher to PATH'],
    notes: ['Requires Haxe compiler on PATH.'],
    links: ['https://github.com/vshaxe/haxe-language-server'],
  },
  lean: {
    summary: 'Install Lean 4 via elan; Marina launches `lake exe lean --server` in the project.',
    windows: ['Install elan from GitHub releases and run elan-init', 'lake --version'],
    macos: ['curl https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh -sSf | sh', 'lake --version'],
    linux: ['curl https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh -sSf | sh', 'lake --version'],
    notes: ['Project should have lakefile.lean / lean-toolchain.'],
    links: ['https://leanprover-community.github.io/get_started.html'],
  },
  matlab: {
    summary: 'Install the MathWorks MATLAB language server and put `matlab-language-server` on PATH.',
    windows: ['Install MATLAB and the MATLAB language server support for your MATLAB version, then add matlab-language-server to PATH'],
    macos: ['Install MATLAB and the MATLAB language server support for your MATLAB version, then add matlab-language-server to PATH'],
    linux: ['Install MATLAB and the MATLAB language server support for your MATLAB version, then add matlab-language-server to PATH'],
    notes: ['Requires a local MATLAB installation/license.'],
    links: ['https://www.mathworks.com/help/matlab/'],
  },
  r: {
    summary: 'Install R and the `languageserver` R package; Marina launches R with languageserver::run().',
    windows: ['winget install RProject.R', 'Rscript -e "install.packages(\'languageserver\', repos=\'https://cloud.r-project.org\')"'],
    macos: ['brew install --cask r', 'Rscript -e "install.packages(\'languageserver\', repos=\'https://cloud.r-project.org\')"'],
    linux: ['sudo apt-get install r-base', 'Rscript -e "install.packages(\'languageserver\', repos=\'https://cloud.r-project.org\')"'],
    notes: ['If R is named Rscript only, set adapters.lsp.servers.r.command to Rscript and args to -e languageserver::run().'],
    links: ['https://github.com/REditorSupport/languageserver'],
  },
  perl: {
    summary: 'Install Perl Navigator (`perlnavigator` or perlnavigator-server) and put it on PATH.',
    windows: ['Install Perl Navigator from npm/GitHub releases and add perlnavigator to PATH'],
    macos: ['npm install -g perlnavigator-server (or download release) and ensure perlnavigator is on PATH'],
    linux: ['npm install -g perlnavigator-server (or download release) and ensure perlnavigator is on PATH'],
    notes: ['Requires Perl on PATH.'],
    links: ['https://github.com/bscan/PerlNavigator'],
  },
  qml: {
    summary: 'Install Qt qmlls and put it on PATH.',
    windows: ['Install Qt 6.5+ with Qt Language Server via Qt Online Installer and add qmlls.exe to PATH'],
    macos: ['Install Qt 6.5+ via Homebrew/official installer and add qmlls to PATH'],
    linux: ['Install qt6-declarative-tools / qmlls package for your distro and put qmlls on PATH'],
    notes: [],
    links: ['https://doc.qt.io/qt-6/qtqml-tool-qmlls.html'],
  },
  gdscript: {
    summary: 'Install a GDScript language server (or Godot LSP) and configure the command.',
    windows: ['Install gdscript-lsp / godot-lsp and set adapters.lsp.servers.gdscript.command to the executable'],
    macos: ['Install gdscript-lsp / godot-lsp and set adapters.lsp.servers.gdscript.command to the executable'],
    linux: ['Install gdscript-lsp / godot-lsp and set adapters.lsp.servers.gdscript.command to the executable'],
    notes: ['Some GDScript servers require running Godot editor with LSP enabled and a TCP port; set custom command/args accordingly.'],
    links: ['https://github.com/godotengine/godot'],
  },
  solidity: {
    summary: 'Install a Solidity language server and put `solidity-language-server` on PATH.',
    windows: ['npm install -g @nomicfoundation/solidity-language-server', 'solidity-language-server --version'],
    macos: ['npm install -g @nomicfoundation/solidity-language-server', 'solidity-language-server --version'],
    linux: ['npm install -g @nomicfoundation/solidity-language-server', 'solidity-language-server --version'],
    notes: ['Requires Node/npm. Marina launches with --stdio.'],
    links: ['https://github.com/NomicFoundation/hardhat-vscode'],
  },
  svg: {
    summary: 'Install Eclipse LemMinX XML language server and put `lemminx` on PATH.',
    windows: ['Download LemMinX release zip from GitHub, extract, and add lemminx.bat/lemminx.exe to PATH'],
    macos: ['brew install lemminx (or download LemMinX release and put lemminx on PATH)'],
    linux: ['Download LemMinX release zip from GitHub, extract, and put lemminx on PATH'],
    notes: ['Requires Java 11+ on PATH.'],
    links: ['https://github.com/eclipse-lemminx/lemminx'],
  },
  graphql: {
    summary: 'Install graphql-language-service-cli and ensure `graphql-lsp` is on PATH.',
    windows: ['npm install -g graphql-language-service-cli', 'graphql-lsp --version'],
    macos: ['npm install -g graphql-language-service-cli', 'graphql-lsp --version'],
    linux: ['npm install -g graphql-language-service-cli', 'graphql-lsp --version'],
    notes: ['Marina launches `graphql-lsp server -m stream`.'],
    links: ['https://github.com/graphql/graphiql/tree/main/packages/graphql-language-service-cli'],
  },
  vhdl: {
    summary: 'Install vhdl_ls and put it on PATH.',
    windows: ['cargo install vhdl_ls (requires Rust/Cargo)', 'vhdl_ls --version'],
    macos: ['brew install vhdl_ls (or cargo install vhdl_ls)', 'vhdl_ls --version'],
    linux: ['cargo install vhdl_ls (or install from your distro)', 'vhdl_ls --version'],
    notes: [],
    links: ['https://github.com/VHDL-LS/rust_hdl'],
  },
  d: {
    summary: 'Install serve-d (D language server) and put it on PATH.',
    windows: ['Install serve-d via dub: dub fetch serve-d && dub run serve-d -- --version, or download release; add serve-d.exe to PATH'],
    macos: ['Install serve-d via dub or GitHub release and add serve-d to PATH'],
    linux: ['Install serve-d via dub or GitHub release and add serve-d to PATH'],
    notes: ['Requires D compiler/dub on PATH.'],
    links: ['https://github.com/Pure-D/serve-d'],
  },
  tcl: {
    summary: 'Install tcl-lsp and put it on PATH.',
    windows: ['Install tcl-lsp (from upstream release or package manager) and add it to PATH'],
    macos: ['Install tcl-lsp (from upstream release or package manager) and add it to PATH'],
    linux: ['Install tcl-lsp (from upstream release or package manager) and add it to PATH'],
    notes: [],
    links: ['https://github.com/bitwisecook/tcl-lsp'],
  },
  vala: {
    summary: 'Install vala-language-server and put it on PATH.',
    windows: ['Use WSL or build vala-language-server from source and add it to PATH'],
    macos: ['Install vala-language-server via your package manager or build from source and add it to PATH'],
    linux: ['sudo apt-get install vala-language-server (or build from source)', 'vala-language-server --version'],
    notes: ['Requires Vala/GLib development packages for indexing.'],
    links: ['https://github.com/vala-lang/vala-language-server'],
  },
  jsonnet: {
    summary: 'Install jsonnet-language-server and put it on PATH.',
    windows: ['Install jsonnet-language-server via npm/Go/upstream release and add it to PATH'],
    macos: ['Install jsonnet-language-server via package manager or upstream release and put it on PATH'],
    linux: ['Install jsonnet-language-server via package manager or upstream release and put it on PATH'],
    notes: ['Marina launches `jsonnet-language-server --stdio`.'],
    links: ['https://github.com/google/jsonnet'],
  },
  powershell: {
    summary: 'Install PowerShell Editor Services and configure the launch command/args.',
    windows: ['pwsh -NoLogo -NoProfile -Command "Install-Module PowerShellEditorServices -Scope CurrentUser -Force"', 'Find Start-EditorServices.ps1 under the installed module and create a PowerShellEditorServices launcher on PATH'],
    macos: ['pwsh -NoLogo -NoProfile -Command "Install-Module PowerShellEditorServices -Scope CurrentUser -Force"', 'Find Start-EditorServices.ps1 and create a PowerShellEditorServices launcher on PATH'],
    linux: ['pwsh -NoLogo -NoProfile -Command "Install-Module PowerShellEditorServices -Scope CurrentUser -Force"', 'Find Start-EditorServices.ps1 and create a PowerShellEditorServices launcher on PATH'],
    notes: ['PowerShell Editor Services usually needs Start-EditorServices.ps1 arguments; override adapters.lsp.servers.powershell.command and args if needed.'],
    links: ['https://github.com/PowerShell/PowerShellEditorServices'],
  },
  jinja: {
    summary: 'Install jinja-lsp and put it on PATH.',
    windows: ['pip install jinja-lsp', 'jinja-lsp --version'],
    macos: ['pip install jinja-lsp', 'jinja-lsp --version'],
    linux: ['pip install jinja-lsp', 'jinja-lsp --version'],
    notes: [],
    links: ['https://github.com/jinja-lsp/jinja-lsp'],
  },
  angular: {
    summary: 'Install the Angular language server and configure `ngserver` args.',
    windows: ['npm install -g @angular/language-server', 'Point adapters.lsp.servers.angular.command to the ngserver launcher'],
    macos: ['npm install -g @angular/language-server', 'Point adapters.lsp.servers.angular.command to the ngserver launcher'],
    linux: ['npm install -g @angular/language-server', 'Point adapters.lsp.servers.angular.command to the ngserver launcher'],
    notes: ['Angular language server requires --tsProbeLocations / --ngProbeLocations in many setups; set args under adapters.lsp.servers.angular.'],
    links: ['https://github.com/angular/angular-cli'],
  },
  cuda: {
    summary: 'Install clangd (LLVM); enable CUDA via clangd flags and compile_commands.json.',
    windows: ['winget install LLVM.LLVM', 'clangd --version'],
    macos: ['brew install llvm', 'clangd --version'],
    linux: ['sudo apt-get install clangd', 'clangd --version'],
    notes: ['Add compile_commands.json with CUDA flags; configure adapters.lsp.servers.cuda.command/args if needed.'],
    links: ['https://clangd.llvm.org/installation'],
  },
  opencl: {
    summary: 'Install clangd (LLVM); enable OpenCL via clangd flags and compile_commands.json.',
    windows: ['winget install LLVM.LLVM', 'clangd --version'],
    macos: ['brew install llvm', 'clangd --version'],
    linux: ['sudo apt-get install clangd', 'clangd --version'],
    notes: ['Add compile_commands.json with OpenCL flags; configure adapters.lsp.servers.opencl.command/args if needed.'],
    links: ['https://clangd.llvm.org/installation'],
  },
  systemverilog: {
    summary: 'Install svlangserver (or verible-verilog-ls) and put it on PATH.',
    windows: ['Install svlangserver / verible-verilog-ls from releases and add to PATH'],
    macos: ['brew install verible (or install svlangserver) and ensure the command is on PATH'],
    linux: ['Download verible release or svlangserver and put on PATH'],
    notes: ['If you use verible-verilog-ls, set adapters.lsp.servers.systemverilog.command.'],
    links: ['https://github.com/chipsalliance/verible'],
  },
  nushell: {
    summary: 'Install Nushell (with --lsp support) and ensure `nu` is on PATH.',
    windows: ['winget install Nushell.Nushell', 'nu --version'],
    macos: ['brew install nushell', 'nu --version'],
    linux: ['cargo install nu --locked', 'nu --version'],
    notes: ['Marina launches `nu --lsp`.'],
    links: ['https://www.nushell.sh/book/installation.html'],
  },
  racket: {
    summary: 'Install racket-langserver via raco or release and put it on PATH.',
    windows: ['raco pkg install racket-langserver', 'racket-langserver --version'],
    macos: ['raco pkg install racket-langserver', 'racket-langserver --version'],
    linux: ['raco pkg install racket-langserver', 'racket-langserver --version'],
    notes: ['Requires Racket on PATH.'],
    links: ['https://github.com/jeapostrophe/racket-langserver'],
  },
  scheme: {
    summary: 'Install scheme-langserver and put it on PATH.',
    windows: ['Install scheme-langserver from upstream release/source and add to PATH'],
    macos: ['Install scheme-langserver from upstream release/source and add to PATH'],
    linux: ['Install scheme-langserver from upstream release/source and add to PATH'],
    notes: [],
    links: ['https://github.com/ufo5260987423/scheme-langserver'],
  },
  vbnet: {
    summary: 'Install OmniSharp (omnisharp-roslyn) for VB.NET; Marina launches `OmniSharp -lsp`.',
    windows: ['Download omnisharp-win-x64.zip from GitHub releases, extract it, and add OmniSharp.exe to PATH', 'OmniSharp.exe -lsp'],
    macos: ['Download omnisharp-osx-x64.zip from GitHub releases, extract it, and add OmniSharp to PATH', './OmniSharp -lsp'],
    linux: ['Download omnisharp-linux-x64.zip from GitHub releases, extract it, and add OmniSharp to PATH', './OmniSharp -lsp'],
    notes: ['Marina can also auto-install the official OmniSharp release asset into its managed folder.'],
    links: ['https://github.com/OmniSharp/omnisharp-roslyn/releases'],
  },
  wolfram: {
    summary: 'Install Wolfram Language Server and put `wolfram-language-server` on PATH.',
    windows: ['Install Wolfram Language Server from upstream release/source and add to PATH'],
    macos: ['Install Wolfram Language Server from upstream release/source and add to PATH'],
    linux: ['Install Wolfram Language Server from upstream release/source and add to PATH'],
    notes: ['Requires Wolfram Engine/Mathematica for full analysis.'],
    links: ['https://github.com/WolframResearch/WolframLanguageServer'],
  },
};

function getManualGuide(id) {
  if (MANUAL_GUIDES[id]) return MANUAL_GUIDES[id];
  return { summary: 'Install this language server manually and ensure its command is on PATH.', windows: [], macos: [], linux: [], notes: ['You can override adapters.lsp.servers.<id>.command/args in marina.config.json.'], links: [] };
}

// Extra runnable commands for manual recipes: ensures every OS section has at
// least one actionable command that Marina can execute for the detected OS.
const MANUAL_RUNNABLE_EXTRA = {
  swift: {
    linux: ['curl -fL -o swift.tar.gz https://download.swift.org/swift-6.2-release/ubuntu2404/swift-6.2-RELEASE/swift-6.2-RELEASE-ubuntu24.04.tar.gz'],
  },
  elixir: {
    windows: ['git clone https://github.com/elixir-lsp/elixir-ls.git && cd elixir-ls && mix deps.get && mix compile && mix elixir_ls.release -o release'],
  },
  scala: {
    windows: ['powershell -NoProfile -Command "Invoke-WebRequest https://github.com/coursier/coursier/releases/latest/download/cs-x86_64-pc-win32.zip -OutFile cs.zip; Expand-Archive -Force cs.zip .; .\\cs.exe install metals"'],
  },
  haskell: {
    windows: ['winget install Haskell.GHCup', 'ghcup install hls'],
    linux: ['curl --proto =https --tlsv1.2 -sSf https://get-ghcup.haskell.org -o get-ghcup.sh && BOOTSTRAP_HASKELL_NONINTERACTIVE=1 sh get-ghcup.sh', 'ghcup install hls'],
  },
  nix: {
    windows: ['wsl --install', 'wsl -- nix profile install nixpkgs#nixd'],
  },
  ocaml: {
    windows: ['opam init --disable-sandboxing', 'opam install ocaml-lsp-server'],
  },
  erlang: {
    windows: ['winget install Erlang.ErlangOTP', 'git clone https://github.com/erlang-ls/erlang_ls.git'],
    macos: ['brew install erlang', 'git clone https://github.com/erlang-ls/erlang_ls.git'],
    linux: ['sudo apt-get install -y erlang', 'git clone https://github.com/erlang-ls/erlang_ls.git'],
  },
  crystal: {
    windows: ['wsl --install', 'git clone https://github.com/crystal-lang-tools/scry.git'],
    macos: ['brew install crystal', 'git clone https://github.com/crystal-lang-tools/scry.git'],
    linux: ['sudo apt-get install -y crystal', 'git clone https://github.com/crystal-lang-tools/scry.git'],
  },
  pascal: {
    windows: ['winget install Lazarus.Lazarus', 'git clone https://github.com/BeRo1985/pasls.git'],
    macos: ['brew install fpc lazarus', 'git clone https://github.com/BeRo1985/pasls.git'],
    linux: ['sudo apt-get install -y fpc lazarus', 'git clone https://github.com/BeRo1985/pasls.git'],
  },
  groovy: {
    windows: ['git clone https://github.com/palantir/groovy-language-server.git && cd groovy-language-server && gradlew.bat build'],
    macos: ['git clone https://github.com/palantir/groovy-language-server.git && cd groovy-language-server && ./gradlew build'],
    linux: ['git clone https://github.com/palantir/groovy-language-server.git && cd groovy-language-server && ./gradlew build'],
  },
  haxe: {
    windows: ['winget install Haxe.Haxe', 'git clone https://github.com/vshaxe/haxe-language-server.git'],
    macos: ['brew install haxe', 'git clone https://github.com/vshaxe/haxe-language-server.git'],
    linux: ['sudo apt-get install -y haxe', 'git clone https://github.com/vshaxe/haxe-language-server.git'],
  },
  lean: {
    windows: ['powershell -NoProfile -Command "Invoke-WebRequest https://raw.githubusercontent.com/leanprover/elan/master/elan-init.ps1 -UseBasicParsing | Invoke-Expression"'],
  },
  matlab: {
    windows: ['matlab-language-server --version'],
    macos: ['matlab-language-server --version'],
    linux: ['matlab-language-server --version'],
  },
  qml: {
    windows: ['pip install aqtinstall', 'aqt install-qt windows desktop 6.5.0 win64_msvc2019_64 -m qtdeclarative', 'qmlls --version'],
    macos: ['brew install qt', 'qmlls --version'],
    linux: ['sudo apt-get install -y qt6-declarative-dev-tools', 'qmlls --version'],
  },
  gdscript: {
    windows: ['winget install GodotEngine.Godot'],
    macos: ['brew install --cask godot'],
    linux: ['sudo snap install godot --classic'],
  },
  svg: {
    windows: ['git clone https://github.com/eclipse-lemminx/lemminx.git'],
    macos: ['brew install lemminx'],
    linux: ['git clone https://github.com/eclipse-lemminx/lemminx.git'],
  },
  d: {
    windows: ['dub fetch serve-d && dub run serve-d -- --version'],
    macos: ['dub fetch serve-d && dub run serve-d -- --version'],
    linux: ['dub fetch serve-d && dub run serve-d -- --version'],
  },
  vala: {
    windows: ['wsl --install', 'git clone https://github.com/vala-lang/vala-language-server.git'],
    macos: ['brew install vala', 'git clone https://github.com/vala-lang/vala-language-server.git'],
    linux: ['sudo apt-get install -y vala-language-server'],
  },
  systemverilog: {
    windows: ['git clone https://github.com/chipsalliance/verible.git'],
    macos: ['brew install verible'],
    linux: ['git clone https://github.com/chipsalliance/verible.git'],
  },
  scheme: {
    windows: ['git clone https://github.com/ufo5260987423/scheme-langserver.git'],
    macos: ['git clone https://github.com/ufo5260987423/scheme-langserver.git'],
    linux: ['git clone https://github.com/ufo5260987423/scheme-langserver.git'],
  },
  wolfram: {
    windows: ['git clone https://github.com/WolframResearch/WolframLanguageServer.git'],
    macos: ['git clone https://github.com/WolframResearch/WolframLanguageServer.git'],
    linux: ['git clone https://github.com/WolframResearch/WolframLanguageServer.git'],
  },
};

const GUIDE_PROSE_PREFIX = /^(Download|Install|Add|Point|Use|Set|Requires?|Configure|Create|Find|Extract|Ensure|Open|Build|Put|Copy|Place|Enable|Select|Check|Update|Clone|Run|Edit|After installing|Optional override|Note|See|This|For|If|On|When|Make|Keep)\b/i;
const GUIDE_SHELL_WORDS = new Set(['winget','scoop','choco','brew','apt','apt-get','sudo','npm','npx','pnpm','yarn','pip','pip3','python','py','go','cargo','rustup','dotnet','gem','composer','opam','ghcup','raco','dub','curl','wget','git','mkdir','cd','export','set','pwsh','powershell','Rscript','R','lake','elan','dart','cs','coursier','sourcekit-lsp','phpactor','ruby','java','javac','nu','zls','gleam','elixir','mix','node','deno','bun','tar','unzip','Expand-Archive','Invoke-WebRequest','marina','clangd','xcode-select','xcrun','wsl','nix','nixd','ocaml','ocamllsp','erlang','rebar3','fpc','lazbuild','gradle','gradlew','gradlew.bat','haxelib','haxe','racket','scry','crystal','shards','ghc','lean','matlab-language-server','qmlls','wolfram-language-server','aqt','snap','php','pecl','rvm','rbenv','conda','mamba','mise','asdf','volta','fnm']);

function isRunnableGuideCommand(command) {
  const s = String(command == null ? '' : command).trim();
  if (!s) return false;
  if (GUIDE_PROSE_PREFIX.test(s)) return false;
  if (/\s\(or\s/i.test(s) || /\band ensure\b/i.test(s) || /\bor build from source\b/i.test(s)) return false;
  if (/^marina\s+lsp\s+(install|status|smoke)/.test(s)) return true;
  const first = s.split(/\s+/)[0].replace(/^["']|["']$/g, '');
  const base = first.replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
  if (GUIDE_SHELL_WORDS.has(base)) return true;
  if (/^[A-Za-z_][A-Za-z0-9_]*=\S+\s+/.test(s)) return true;
  if (/^([A-Za-z]:\\|\.{0,2}[\/\\]|~\/|"\/|'\/)/.test(s)) return true;
  return false;
}

function annotateGuide(guide) {
  const g = guide || {};
  const out = {};
  for (const os of ['windows', 'macos', 'linux']) {
    out[os] = (Array.isArray(g[os]) ? g[os] : []).map((command, index) => ({ index, command, runnable: isRunnableGuideCommand(command) }));
  }
  return out;
}

function buildInstallGuide(recipe) {
  const r = recipe || {};
  const base = getManualGuide(r.id) || {};
  const inst = r.install || { kind: 'manual', hint: r.installHint || '' };
  const windows = Array.isArray(base.windows) ? base.windows.slice() : [];
  const macos = Array.isArray(base.macos) ? base.macos.slice() : [];
  const linux = Array.isArray(base.linux) ? base.linux.slice() : [];
  const notes = Array.isArray(base.notes) ? base.notes.slice() : [];
  const links = Array.isArray(base.links) ? base.links.slice() : [];
  const usefulManual = windows.length || macos.length || linux.length || notes.length || links.length;
  const auto = inst.kind && inst.kind !== 'manual';
  const autoCmd = 'marina lsp install ' + r.id;
  const summaryParts = [];
  if (auto) {
    let what;
    if (inst.kind === 'release') {
      what = 'official release asset ' + (inst.bin || 'binary') + (inst.version ? ' (' + inst.version + ')' : '');
    } else {
      const pkgs = [].concat(Array.isArray(inst.packages) ? inst.packages : [], inst.package ? [inst.package] : []);
      what = inst.kind + ' package' + (pkgs.length > 1 ? 's' : '') + (pkgs.length ? ' ' + pkgs.join(', ') : '');
    }
    summaryParts.push('Automatic managed install: ' + what + ' into $MARINA_HOME/lsp-servers (no admin/global); run ' + autoCmd + ' or click Install.');
    if (Array.isArray(inst.requires) && inst.requires.length) summaryParts.push('Requires on PATH: ' + inst.requires.join(', ') + '.');
    if (usefulManual && base.summary) summaryParts.push('Manual alternative: ' + base.summary);
  } else if (base.summary) {
    summaryParts.push(base.summary);
  }
  const extraFor = MANUAL_RUNNABLE_EXTRA[r.id] || {};
  for (const [os, arr] of [['windows', windows], ['macos', macos], ['linux', linux]]) {
    const extra = Array.isArray(extraFor[os]) ? extraFor[os] : [];
    for (let i = extra.length - 1; i >= 0; i -= 1) if (!arr.includes(extra[i])) arr.unshift(extra[i]);
  }
  if (auto) {
    if (!windows.includes(autoCmd)) windows.unshift(autoCmd);
    if (!macos.includes(autoCmd)) macos.unshift(autoCmd);
    if (!linux.includes(autoCmd)) linux.unshift(autoCmd);
  }
  return {
    summary: summaryParts.join(' ') || base.summary || 'Install and configure this language server.',
    windows, macos, linux, notes, links,
  };
}

module.exports = { MANUAL_GUIDES, getManualGuide, buildInstallGuide, isRunnableGuideCommand, annotateGuide, MANUAL_RUNNABLE_EXTRA };
