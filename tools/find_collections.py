import os, re, json

pat = re.compile(r'collection\(["\']([a-zA-Z0-9_-]+)["\']\)')
collections = {}

for root, dirs, files in os.walk('apps/web'):
    if any(skip in root for skip in ['node_modules', '.next', '.open-next']):
        continue
    for f in files:
        if f.endswith(('.ts', '.tsx', '.js', '.jsx')):
            fp = os.path.join(root, f).replace('\\', '/')
            try:
                with open(fp, 'r', encoding='utf-8', errors='ignore') as fo:
                    text = fo.read()
                    matches = pat.findall(text)
                    for m in matches:
                        if m not in collections:
                            collections[m] = []
                        collections[m].append(fp)
            except:
                pass

for col, files in sorted(collections.items()):
    print(f'Collection "{col}": {len(files)} occurrences')
    for f in files[:5]:
        print('  ', f)

