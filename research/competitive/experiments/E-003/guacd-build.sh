#!/usr/bin/env bash
# User-local guacd 1.6.0 build (RDP-only) for the NetPlus RDP blocker.
# Run inside WSL Ubuntu 22.04 as the normal user; no sudo.
# Writes everything under ~/guacd-build. See D-004 for the decision.
set -euo pipefail

ROOT="${HOME}/guacd-build"
PREFIX="${HOME}/.local/guacd-1.6.0"
mkdir -p "$ROOT"
cd "$ROOT"

if [ ! -x "$PREFIX/sbin/guacd" ]; then
  DEPS="$ROOT/deps"
  mkdir -p "$DEPS"
  if [ ! -d "$DEPS/usr" ]; then
    apt-get download \
      pkg-config libtool libtool-bin \
      libcairo2-dev libjpeg-turbo8-dev libpng-dev zlib1g-dev uuid-dev libssl-dev \
      freerdp2-dev libwinpr2-dev \
      libcairo2 libfreerdp2-2 libfreerdp-client2-2 libwinpr2-2 \
      libjpeg-turbo8 libpng16-16 libuuid1 zlib1g
    for d in *.deb; do dpkg-deb -x "$d" "$DEPS"; done
  fi

  export PATH="$DEPS/usr/bin:$PATH"
  export PKG_CONFIG_SYSROOT_DIR="$DEPS"
  export PKG_CONFIG_LIBDIR="$DEPS/usr/lib/x86_64-linux-gnu/pkgconfig:$DEPS/usr/share/pkgconfig"
  export CPPFLAGS="-I$DEPS/usr/include -I$DEPS/usr/include/x86_64-linux-gnu -I$DEPS/usr/include/cairo"
  export LDFLAGS="-L$DEPS/usr/lib/x86_64-linux-gnu"

  if [ ! -d guacamole-server-1.6.0 ]; then
    curl -fLO https://archive.apache.org/dist/guacamole/1.6.0/source/guacamole-server-1.6.0.tar.gz
    tar xzf guacamole-server-1.6.0.tar.gz
  fi
  cd guacamole-server-1.6.0
  ./configure --prefix="$PREFIX" \
    --with-rdp --with-ssl \
    --without-vnc --without-ssh --without-telnet \
    --without-pango --without-terminal \
    --disable-kubernetes --disable-guacenc --disable-guaclog \
    --with-freerdp-plugin-dir="$PREFIX/lib/freerdp2"
  make -j2
  make install
fi

echo "== built =="
find "$PREFIX" -name 'libguac-client-rdp.so*'
strings "$PREFIX"/lib/guacamole/protocols/libguac-client-rdp.so | grep -x -e cert-tofu -e cert-fingerprints
echo "Run: LD_LIBRARY_PATH=$PREFIX/lib $PREFIX/sbin/guacd -f -b 127.0.0.1 -l 14822"
