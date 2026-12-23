#!/usr/bin/env python3
"""Reads compose.yaml the way Docker does, with each helper alone and with all of them,
and without and with the settings that the guide names. No helper may share a network
with another one, a port of this machine may only open where it should, and nothing may
tell Maple's helper to trust somebody else, or hold a key.
"""

import json
import os
import re
import subprocess
import sys
from ipaddress import ip_address, ip_network
from pathlib import Path

root = Path(__file__).parent.parent
FORBIDDEN = ["MAPLE_BACKEND_URL", "MAPLE_PCR0_ENVIRONMENT", "MAPLE_API_KEY"]
HELPERS = {
    "director": {"scene-director", "scene-director-model"},
    "director-vulkan": {"scene-director-vulkan", "scene-director-model"},
    "voices": {"voice-helper", "voice-helper-files"},
    "maple": {"maple-proxy"},
}
# The name that InnKeeper calls, who answers, and on which network.
CALLED = {
    "scene-director": (["scene-director", "scene-director-vulkan"], "director"),
    "maple-proxy": (["maple-proxy"], "maple"),
    "voice-helper": (["voice-helper"], "voices"),
}
SETTINGS = [
    "INNKEEPER_LISTEN", "INNKEEPER_PORT", "INNKEEPER_ADMIN_PORT", "INNKEEPER_BACKUPS",
    "INNKEEPER_NETWORK", "INNKEEPER_NETWORK_EXISTS", "INNKEEPER_MEMORY",
    "INNKEEPER_HELPER_GATEWAY", "INNKEEPER_HELPER_RANGE",
]


def expect(what, found, right):
    if found != right:
        sys.exit(f"{what}: expected {right}, found {found}")


def read(profiles=(), **settings):
    keep = {name: os.environ[name] for name in ["PATH", "HOME", "DOCKER_CONFIG"] if name in os.environ}
    command = ["docker", "compose", "--env-file", "/dev/null", "--project-name", "inn", "-f", "compose.yaml",
               "config", "--format", "json"]
    done = subprocess.run(command, cwd=root, capture_output=True, text=True,
                          env={**keep, "COMPOSE_PROFILES": ",".join(profiles), **settings})
    if done.returncode or done.stderr:
        sys.exit(f"{profiles} {settings}: {done.stderr}")
    return json.loads(done.stdout)


def ports(file):
    return [(one["host_ip"], one.get("published", ""), one["target"])
            for one in file["services"]["innkeeper"]["ports"]]


def addresses(file):
    """The names that InnKeeper knows without asking Docker, and where they lead."""
    return dict(re.split("[=:]", one, maxsplit=1) for one in file["services"]["innkeeper"]["extra_hosts"])


def check_names(file):
    """Docker looks a name up in every network, also in the proxy's."""
    known = addresses(file)
    expect("fixed names", set(known), {"host.docker.internal", *CALLED})
    for name, (answering, network) in CALLED.items():
        for service in answering:
            found = file["services"][service]["networks"][network]["ipv4_address"]
            expect(f"the address of {service}", found, known[name])
        if ip_address(known[name]) not in ip_network(ranges(file)[network]):
            sys.exit(f"{name} at {known[name]} is outside the network {network}")


def check_memory(file, megabytes):
    """The same twice means no swap, so nothing on its way to an AI is written to a disk."""
    one = file["services"]["innkeeper"]
    right = str(megabytes * 1024 * 1024)
    expect("memory and swap", (one.get("mem_limit"), one.get("memswap_limit")), (right, right))


def ranges(file):
    return {name: network["ipam"]["config"][0]["subnet"]
            for name, network in file["networks"].items() if network.get("ipam")}


for name in ["compose.yaml", "compose.build.yaml"]:
    for setting in FORBIDDEN:
        if setting in (root / name).read_text():
            sys.exit(f"{name} must not set {setting}")

for profiles in [(), *((name,) for name in HELPERS), tuple(HELPERS)]:
    file = read(profiles)
    services = file["services"]
    helpers = set().union(*(HELPERS[name] for name in profiles))
    expect(f"services with {profiles}", set(services), {"innkeeper", *helpers})
    for name in helpers:
        for what in ["ports", "network_mode", "privileged", "cap_add"]:
            expect(f"{what} of {name}", services[name].get(what), None)
        expect(f"cap_drop of {name}", services[name]["cap_drop"], ["ALL"])

    # Who meets whom. Only InnKeeper meets anybody.
    for network in file["networks"]:
        there = {name for name, one in services.items() if network in one["networks"]}
        directors = {"scene-director", "scene-director-vulkan"}
        if there - {"innkeeper"} not in (set(), directors) and len(there - {"innkeeper"}) > 1:
            sys.exit(f"{sorted(there)} are together on the network {network}")
        if network == "default":
            expect("the proxy's network", there, {"innkeeper"})
        if network.endswith(("-download", "-out")) and "innkeeper" in there:
            sys.exit(f"InnKeeper is on {network}")

check_names(read(HELPERS))
check_names(read(HELPERS, INNKEEPER_HELPER_RANGE="10.214"))

# Empty is the same as not given, because the programs that run compose files hand on
# empty settings too.
for settings in [{}, dict.fromkeys(SETTINGS, "")]:
    file = read(**settings)
    expect("ports", ports(file), [("127.0.0.1", "8080", 8080), ("127.0.0.1", "", 8081)])
    check_memory(file, 1536)
    default = file["networks"]["default"]
    expect("the network", (default["name"], default.get("external", False)), ("inn_default", False))
    expect("ranges", ranges(file), {
        "director": "10.213.87.0/28", "maple": "10.213.88.0/28", "voices": "10.213.89.0/28",
    })
    backups = [one for one in file["services"]["innkeeper"]["volumes"] if one["target"] == "/backups"]
    expect("backups", [(one["type"], one["source"]) for one in backups], [("volume", "backups")])
    for name in ["director", "voices", "maple"]:
        closed = file["networks"][name]
        expect(f"{name} without a way out", closed["internal"], True)
        expect(f"{name} without this machine", closed["driver_opts"],
               {"com.docker.network.bridge.gateway_mode_ipv4": "isolated"})

check_memory(read(INNKEEPER_MEMORY="3g"), 3072)

# Nobody chose a port for /admin, so it opens to this machine only.
expect("ports without one for /admin", ports(read(INNKEEPER_LISTEN="192.168.1.20")),
       [("192.168.1.20", "8080", 8080), ("127.0.0.1", "", 8081)])
expect("ports with one for /admin", ports(read(INNKEEPER_ADMIN_PORT="8091")),
       [("127.0.0.1", "8080", 8080), ("127.0.0.1", "8091", 8081)])

file = read(INNKEEPER_LISTEN="192.168.1.20", INNKEEPER_PORT="8090", INNKEEPER_ADMIN_PORT="8091",
            INNKEEPER_NETWORK="proxy", INNKEEPER_NETWORK_EXISTS="true",
            INNKEEPER_HELPER_RANGE="10.214", INNKEEPER_HELPER_GATEWAY="nat")
expect("given ports", ports(file), [("192.168.1.20", "8090", 8080), ("192.168.1.20", "8091", 8081)])
default = file["networks"]["default"]
expect("a given network", (default["name"], default["external"]), ("proxy", True))
expect("given ranges", {one[:7] for one in ranges(file).values()}, {"10.214."})
