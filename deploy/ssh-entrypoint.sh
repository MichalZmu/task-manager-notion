#!/bin/sh
# Installed as root:root 0755; authorized_keys forces this command with restrict.
set -eu
exec /usr/bin/flock -w 900 /run/lock/task-manager-notion-deploy.lock \
  /usr/bin/node --input-type=module -e '
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { deployRelease } from "/usr/local/lib/task-manager-notion/release.js";
const release = deployRelease(fs.readFileSync(0), {
  releases: "/srv/task-manager-notion-releases",
  current: "/srv/task-manager-notion",
  run: (command, args) => execFileSync(command, args, { encoding: "utf8", timeout: 300000 }),
});
console.log(`Deployed ${release}`);
'
