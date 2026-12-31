# The image devcontainer.json builds: a base image, mise, and the system packages and tools the project declares for
# `mise run setup`. Put a system package in mise.toml's [bootstrap.packages] and a tool in its [tools], so that CI has them
# too. Add here what mise.toml can't declare.
# Context7: /jdx/mise, "Pre-install tools for devcontainers"
# The Ubuntu release is the one of CI's runner, so that both get the same system packages: `ci:ubuntu` compares them, and
# Renovate keeps what follows the version in a tag.
# Context7: /renovatebot/renovate, "docker version compatibility suffix"
FROM mcr.microsoft.com/devcontainers/base:3.0.14-ubuntu24.04@sha256:88171bb581e19bbb45db77a16a3a5475e2f9ddce025b044c2e5a69a6a1e24fa1

COPY --from=ghcr.io/jdx/mise:2026.12.23@sha256:dd4b1599cfb3b0d7c06ce8bb91e1bae6d54a871c9734daab45143dfcd176f8b9 /usr/local/bin/mise /usr/local/bin/mise

# A Coder workspace rebuilds the home directory at every start, so the tools go in the image, in a layer that is
# rebuilt only when a file that pins them changes. All but mise.toml are optional: mise reads a version file when
# mise.toml names its tool in `idiomatic_version_file_enable_tools`.
WORKDIR /opt/toolchain
COPY .config/mise ./.config/mise
COPY mise.toml mise.loc[k] .node-versio[n] .nvmr[c] .python-versio[n] .ruby-versio[n] .go-versio[n] rust-toolchain.tom[l] global.jso[n] package.jso[n] ./
ENV MISE_TRUSTED_CONFIG_PATHS=/workspaces:/opt/toolchain
# uv would put the Python of its tools, such as gdformat, in root's home directory, where the user can't read it.
# Context7: /astral-sh/uv, "UV_PYTHON_INSTALL_DIR"
# direct: setup installs into the home directory, and these go in the system directory.
RUN mise bootstrap packages apply --yes \
  && UV_PYTHON_INSTALL_DIR=/usr/local/share/uv/python mise install --system --include-task-tools --yes && mise reshim --system \
  && rm -rf /var/lib/apt/lists/* /root/.cache/go-build /root/go
# In a layer of its own: a browser's libraries follow the locked version of its package. mise.toml is here again because
# envbuilder, unlike Docker, fails a COPY that finds no file, and a project may have no lockfile.
COPY mise.toml package-lock.jso[n] npm-shrinkwrap.jso[n] pnpm-lock.yam[l] yarn.loc[k] bun.loc[k] uv.loc[k] ./
RUN mise run setup:system && rm -rf /var/lib/apt/lists/* /root/.npm

# The user's own shims come first: a tool a branch adds or bumps is installed in the home directory.
ENV PATH=/home/vscode/.local/share/mise/shims:/usr/local/share/mise/shims:$PATH

# envbuilder takes the user from here, not from devcontainer.json's remoteUser.
USER vscode
