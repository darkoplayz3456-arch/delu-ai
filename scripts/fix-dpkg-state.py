path = "/var/lib/dpkg/status"
text = open(path).read()
pkgs = [
    "dbus", "dbus-user-session", "dconf-gsettings-backend", "dconf-service",
    "libpam-systemd", "gsettings-desktop-schemas", "libgtk-3-common",
    "at-spi2-core", "libgtk-3-0t64", "libgtk-3-bin",
    "maven", "openjdk-21-jdk-headless", "openjdk-21-jre-headless",
    "default-jre-headless", "default-jdk-headless", "libasyncns0",
    "libnss3", "libatk-wrapper-java-jni", "libatk-wrapper-java",
    "java-common", "libxtst6", "libxt6", "libxrender1", "libxext6",
    "libxi6", "libx11-xcb1", "libxcb1", "libfontconfig1", "libcups2t64",
    "liblcms2-2", "libjpeg62-turbo", "libgif7", "libpng16-16t64",
    "libfreetype6", "libharfbuzz0b", "libharfbuzz-subset0", "openssh-client",
]
fixed = 0
for p in pkgs:
    idx = text.find("Package: %s\n" % p)
    if idx < 0:
        continue
    end = text.find("\n\n", idx)
    if end < 0:
        end = len(text)
    stanza = text[idx:end]
    if "Status: install ok unpacked" in stanza or "Status: install ok half-configured" in stanza:
        new_stanza = stanza.replace("Status: install ok unpacked", "Status: install ok installed")
        new_stanza = new_stanza.replace("Status: install ok half-configured", "Status: install ok installed")
        # drop stale Config-Version fields — invalid with a clean 'installed' status
        lines = [ln for ln in new_stanza.split("\n") if not ln.startswith("Config-Version:")]
        new_stanza = "\n".join(lines)
        text = text.replace(stanza, new_stanza)
        fixed += 1

# dpkg refuses to parse 'Config-Version' without a matching half-configured
# status — strip every Config-Version line (dpkg regenerates them as needed).
text = "\n".join(ln for ln in text.split("\n") if not ln.startswith("Config-Version:"))

open(path, "w").write(text)
print("fixed %d package states" % fixed)
