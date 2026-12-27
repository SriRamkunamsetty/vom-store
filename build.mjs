import { mkdir, copyFile } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
await Promise.all([
  copyFile('public/index.html', 'dist/index.html'),
  copyFile('public/editor.html', 'dist/editor.html'),
  copyFile('public/firebase-store.js', 'dist/firebase-store.js'),
  copyFile('public/storefront-firebase.js', 'dist/storefront-firebase.js'),
  copyFile('firebase-applet-config.json', 'dist/firebase-applet-config.json'),
  copyFile('catalog.json', 'dist/catalog.json'),
  copyFile('categories.json', 'dist/categories.json')
]);
