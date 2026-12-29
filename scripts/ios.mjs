#!/usr/bin/env node
/*
 * iOS app (Capacitor), for the workflow .github/workflows/ios.yml:
 *
 *   node scripts/ios.mjs version
 *     Prints "marketing=…" and "build=…" for the current version (scripts/version.mjs), to give
 *     to xcodebuild (MARKETING_VERSION, CURRENT_PROJECT_VERSION). iOS wants three numbers for the
 *     version shown (26.12.1, the prerelease left out: 26.12.1-beta.2 is 26.12.1) and a build
 *     number that grows: the versionCode of the Android app (beta < rc < stable).
 *
 *   node scripts/ios.mjs sign
 *     Manual signing of the App target only (not of the Swift packages it builds, which cannot
 *     take a provisioning profile), from IOS_TEAM_ID and IOS_PROFILE_NAME: Apple Distribution
 *     identity, the profile installed by the workflow. Never committed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FORMAT, androidVersionCode, clientVersion } from './version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function version() {
  const v = clientVersion();
  const m = FORMAT.exec(v);
  const marketing = m ? `${+m[1]}.${+m[2]}.${+(m[3] ?? 0)}` : '0.0.1';
  console.log(`marketing=${marketing}`);
  console.log(`build=${androidVersionCode(v)}`);
}

function sign() {
  const team = process.env.IOS_TEAM_ID;
  const profile = process.env.IOS_PROFILE_NAME;
  if (!team || !profile) {
    console.error('IOS_TEAM_ID and IOS_PROFILE_NAME are needed');
    process.exit(1);
  }
  const file = join(root, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  const s = readFileSync(file, 'utf8');
  // The build configurations of the App target: those that name the bundle identifier
  let n = 0;
  const out = s.replace(/buildSettings = \{([^{}]*?(?:\([^()]*\)[^{}]*?)*)PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g, (all) => {
    n++;
    return all
      .replace(/CODE_SIGN_STYLE = \w+;/, 'CODE_SIGN_STYLE = Manual;')
      .replace('buildSettings = {', `buildSettings = {\n\t\t\t\tDEVELOPMENT_TEAM = ${team};\n\t\t\t\tCODE_SIGN_IDENTITY = "Apple Distribution";\n\t\t\t\t"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution";\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = "${profile.replace(/"/g, '\\"')}";`);
  });
  if (!n) throw new Error('No build configuration of the App target in project.pbxproj');
  writeFileSync(file, out);
  console.log(`ios/App: App target signed manually (${n} configurations), team ${team}, profile "${profile}"`);
}

const command = process.argv[2];
if (command === 'version') version();
else if (command === 'sign') sign();
else {
  console.error('Usage: node scripts/ios.mjs version | sign');
  process.exit(1);
}
