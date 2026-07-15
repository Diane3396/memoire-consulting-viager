@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  Push du projet memoire vers GitHub
echo ============================================
echo.
echo PREREQUIS : avoir cree un repo VIDE sur github.com
echo (bouton "New repository", PUBLIC, sans README ni .gitignore)
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [ERREUR] Git n'est pas installe. Telecharge-le sur https://git-scm.com/download/win
    pause
    exit /b 1
)

if exist .git (
    echo [INFO] Un repo git existe deja ici, on le reutilise.
) else (
    git init -b main
)

git add -A
echo.
echo --- Fichiers qui seront versionnes (verification) ---
git status --short
echo.
set /p CONFIRM="Confirmer le commit ? (o/n) : "
if /i not "%CONFIRM%"=="o" exit /b 0

git commit -m "Depot initial - Consulting Project viager (memoire EPITECH)"

echo.
set /p REPO_URL="Colle l'URL du repo GitHub (ex: https://github.com/Diane3396/memoire-consulting-viager.git) : "
git remote remove origin 2>nul
git remote add origin %REPO_URL%
git push -u origin main

echo.
echo Termine. Verifie sur github.com que tout est en ligne.
pause
