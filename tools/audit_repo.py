import os, re, json

patterns = {
    'child_process': re.compile(r'from ["\'](?:node:)?child_process["\']|require\(["\'](?:node:)?child_process["\']\)'),
    'worker_threads': re.compile(r'from ["\'](?:node:)?worker_threads["\']|require\(["\'](?:node:)?worker_threads["\']\)'),
    'better_sqlite3': re.compile(r'from ["\']better-sqlite3["\']|require\(["\']better-sqlite3["\']\)'),
    'sqlite3': re.compile(r'from ["\']sqlite3["\']|require\(["\']sqlite3["\']\)'),
    'node_fs': re.compile(r'from ["\'](?:node:)?fs["\']|from ["\'](?:node:)?fs/promises["\']|require\(["\'](?:node:)?fs["\']\)'),
    'process_cwd': re.compile(r'process\.cwd\(\)'),
    'net': re.compile(r'from ["\'](?:node:)?net["\']|require\(["\'](?:node:)?net["\']\)'),
    'tls': re.compile(r'from ["\'](?:node:)?tls["\']|require\(["\'](?:node:)?tls["\']\)'),
    'dns': re.compile(r'from ["\'](?:node:)?dns["\']|require\(["\'](?:node:)?dns["\']\)'),
    'http2': re.compile(r'from ["\'](?:node:)?http2["\']|require\(["\'](?:node:)?http2["\']\)'),
    'better_auth': re.compile(r'from ["\']better-auth["\']|require\(["\']better-auth["\']\)|betterAuth'),
    'firebase_admin': re.compile(r'from ["\']firebase-admin["\']|require\(["\']firebase-admin["\']\)'),
    'mongodb': re.compile(r'from ["\']mongodb["\']|require\(["\']mongodb["\']\)'),
    'sharp': re.compile(r'from ["\']sharp["\']|require\(["\']sharp["\']\)'),
}

results = {k: [] for k in patterns}

for root, dirs, files in os.walk('apps/web'):
    if any(skip in root for skip in ['node_modules', '.open-next', '.next']):
        continue
    for f in files:
        if f.endswith(('.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs')):
            filepath = os.path.join(root, f).replace('\\', '/')
            try:
                with open(filepath, 'r', encoding='utf-8', errors='ignore') as file_obj:
                    content = file_obj.read()
                    for k, pat in patterns.items():
                        if pat.search(content):
                            results[k].append(filepath)
            except Exception as e:
                pass

for k, flist in results.items():
    print(f'=== {k}: {len(flist)} files ===')
    for f in flist[:15]:
        print('  ', f)
    if len(flist) > 15:
        print(f'   ... and {len(flist) - 15} more')

with open('tools/audit_results.json', 'w', encoding='utf-8') as f:
    json.dump(results, f, indent=2)
print("Saved tools/audit_results.json")

