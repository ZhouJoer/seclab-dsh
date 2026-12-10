ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ENV DEBIAN_FRONTEND=noninteractive
# Pin the Kali redirector to the official kali.download CDN: geo-selected community
# mirrors break whole builds when they drop large packages mid-fetch. The sed is a
# no-op on bases without that sources file.
RUN sed -i 's|http://http.kali.org/kali|http://kali.download/kali|g' /etc/apt/sources.list /etc/apt/sources.list.d/kali.sources 2>/dev/null || true
# The matching libclang-rt-<major>-dev ships the sanitizer runtimes clang links against;
# without it every -fsanitize=address build fails at link time inside the container.
# ubi-reader left the rolling distro index, so the upstream PyPI package supplies ubireader_extract_images.
RUN apt-get -o Acquire::Retries=3 update && apt-get -o Acquire::Retries=3 install -y --no-install-recommends python3 python3-pip python3-venv curl nuclei metasploit-framework john libcrypt1 ca-certificates git build-essential cmake clang llvm cppcheck libpcap-dev zlib1g-dev pkg-config autoconf automake libtool binwalk unblob squashfs-tools radare2 rizin gdb default-jdk ghidra jadx apktool adb fastboot tshark wireshark-common mitmproxy nmap sqlmap nikto ffuf gobuster whatweb && CLANG_MAJOR="$(clang --version | sed -nE '1s/.*clang version ([0-9]+).*/\1/p')" && apt-get -o Acquire::Retries=3 install -y --no-install-recommends "libclang-rt-${CLANG_MAJOR}-dev" && rm -rf /var/lib/apt/lists/* && python3 -m pip install --break-system-packages --no-cache-dir ubi_reader
COPY inspect.py /opt/dsh-toolbox/inspect.py
COPY diffcheck.py /opt/dsh-toolbox/diffcheck.py
RUN python3 /opt/dsh-toolbox/inspect.py 120 > /opt/dsh-toolbox/manifest.json
WORKDIR /workspace
ENTRYPOINT ["sleep", "infinity"]
