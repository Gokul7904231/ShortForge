import os, re

pat = re.compile(r'from ["\']@/lib/auth["\']|from ["\']\.\./lib/auth["\']|from ["\']\.\./\.\./lib/auth["\']|from ["\']@/lib/auth/auth["\']|from ["\']\.\./lib/auth/auth["\']')
found = []
for root, dirs, files in os.walk('apps/web'):
    if any(skip in root for skip in ['node_modules', '.next', '.open-next']):
        continue
    for f in files:
        if f.endswith(('.ts', '.tsx', '.js', '.jsx')):
            fp = os.path.join(root, f).replace('\\', '/')
            try:
                with open(fp, 'r', encoding='utf-8', errors='ignore') as fo:
                    text = fo.read()
                    if pat.search(text):
                        found.append(fp)
            except:
                pass
print(f'Total files: {len(found)}')
for f in found:
    print('  ', f)

