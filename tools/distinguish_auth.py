import os, re

better_auth_pat = re.compile(r'from ["\']@/lib/auth["\']|from ["\']\.\./lib/auth["\']|from ["\']\.\./\.\./lib/auth["\']')
factoryos_auth_pat = re.compile(r'from ["\']@/lib/auth/auth["\']|from ["\']\.\./lib/auth/auth["\']|from ["\']\.\./\.\./lib/auth/auth["\']')

better_auth_files = []
factoryos_auth_files = []

for root, dirs, files in os.walk('apps/web'):
    if any(skip in root for skip in ['node_modules', '.next', '.open-next']):
        continue
    for f in files:
        if f.endswith(('.ts', '.tsx', '.js', '.jsx')):
            fp = os.path.join(root, f).replace('\\', '/')
            try:
                with open(fp, 'r', encoding='utf-8', errors='ignore') as fo:
                    text = fo.read()
                    if better_auth_pat.search(text):
                        better_auth_files.append(fp)
                    if factoryos_auth_pat.search(text):
                        factoryos_auth_files.append(fp)
            except:
                pass

print(f'Better Auth (@/lib/auth) imported by {len(better_auth_files)} files:')
for f in better_auth_files:
    print('  ', f)

print(f'\nFactoryOS Auth (@/lib/auth/auth) imported by {len(factoryos_auth_files)} files:')
for f in factoryos_auth_files[:10]:
    print('  ', f)
print(f'  ... and {len(factoryos_auth_files) - 10} more')

