"""Compile the native entry through an unsigned HAP probe; no signing or device calls."""
import argparse, hashlib, json, os, pathlib, shutil, subprocess

p = argparse.ArgumentParser()
p.add_argument('--studio', required=True)
p.add_argument('--output', required=True)
a = p.parse_args()
repo = pathlib.Path(__file__).resolve().parents[2]
studio = pathlib.Path(a.studio).resolve()
out = pathlib.Path(a.output).resolve()
out.mkdir(parents=True, exist_ok=False)
project = out / 'harmony'
files = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', 'harmony'], cwd=repo).decode().split('\0')
pins = []
for name in sorted(set(files) - {''}):
    source = repo / name
    if not source.is_file():
        continue
    if source.suffix.lower() in {'.p12', '.p7b', '.p7s', '.jks', '.pem', '.key'}:
        raise RuntimeError('Signing material is not a compile input')
    data = source.read_bytes()
    destination = out / name
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(data)
    pins.append({'path': name, 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)})
profile = json.loads((project / 'build-profile.json5').read_text())
assert profile['app']['signingConfigs'] == []
assert all('signingConfig' not in product for product in profile['app']['products'])
for name in ['hvigor', 'hvigor-ohos-plugin']:
    link = project / 'node_modules/@ohos' / name
    target = studio / 'tools/hvigor' / name
    assert target.is_dir()
    link.parent.mkdir(parents=True, exist_ok=True)
    # Paths are command arguments encoded as PowerShell single-quoted literals.
    quote = lambda value: "'" + str(value).replace("'", "''") + "'"
    subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        'New-Item -ItemType Junction -Path ' + quote(link) + ' -Target ' + quote(target) + ' | Out-Null'], check=True)
allowed = {'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'}
env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
user = out / 'tool-user'
for directory in [user, user/'AppData/Local', user/'AppData/Roaming', out/'tmp', out/'hvigor-home', out/'ohpm-home']:
    directory.mkdir(parents=True, exist_ok=True)
env.update(USERPROFILE=str(user), HOME=str(user), APPDATA=str(user/'AppData/Roaming'), LOCALAPPDATA=str(user/'AppData/Local'),
    TEMP=str(out/'tmp'), TMP=str(out/'tmp'), HVIGOR_USER_HOME=str(out/'hvigor-home'), OHPM_HOME=str(out/'ohpm-home'),
    DEVECO_SDK_HOME=str(studio/'sdk'), JAVA_HOME=str(studio/'jbr'), NODE_PATH=str(project/'node_modules'),
    npm_config_offline='true', DEVECO_CLI_DISABLE_TELEMETRY='1',
    PATH=os.pathsep.join([str(studio/'jbr/bin'), str(studio/'tools/node'), str(pathlib.Path(os.environ['SystemRoot'])/'System32'), os.environ['SystemRoot']]))
command = [str(studio/'tools/node/node.exe'), str(studio/'tools/hvigor/hvigor/bin/hvigor.js'),
    'assembleHap', '--mode', 'module', '-p', 'module=entry@default', '-p', 'product=default', '-p', 'buildMode=release',
    '--no-daemon', '--no-parallel', '--stacktrace']
with (out/'stdout.log').open('xb') as stdout, (out/'stderr.log').open('xb') as stderr:
    result = subprocess.run(command, cwd=project, env=env, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr)
report = {'status': 'PASS_ARKTS_UNSIGNED_PROBE' if result.returncode == 0 else 'FAIL', 'exit': result.returncode,
    'command': command, 'sourceRoot': str(repo), 'inputs': pins, 'signing': False, 'deviceCalls': 0,
    'limitations': 'Unsigned compile probe without a web resource overlay. Not a release candidate. No signature, store response or device behavior is verified.'}
(out/'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'exit': result.returncode, 'report': str(out/'report.json')}))
raise SystemExit(result.returncode)
