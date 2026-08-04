#!/usr/bin/env bash
# Builds the app for the project Pages subpath and force-pushes it to the gh-pages branch.
set -euo pipefail

REPO_URL=$(git config --get remote.origin.url)
REPO_NAME=$(basename -s .git "$REPO_URL")
NAME=$(git config user.name)
EMAIL=$(git config user.email)

echo "building for /$REPO_NAME/ …"
BASE_PATH="/$REPO_NAME/" npm run build

# GitHub Pages has no SPA rewrite, so a deep link 404s unless index.html is the fallback.
cp dist/index.html dist/404.html
# Pages runs Jekyll by default, which ignores files beginning with an underscore.
touch dist/.nojekyll

cd dist
rm -rf .git
git init -q -b gh-pages
git add -A
git -c user.name="$NAME" -c user.email="$EMAIL" commit -q -m "Deploy $(git -C .. rev-parse --short HEAD)"
git push -q -f "$REPO_URL" gh-pages
cd ..
rm -rf dist/.git

echo "pushed to gh-pages"
