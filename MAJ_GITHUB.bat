@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  Mise a jour du repo GitHub
echo  (envoie ajouts, modifications ET suppressions)
echo ============================================
echo.

git add -A
echo --- Changements detectes ---
git status --short
echo.
echo (D = supprime, M = modifie, A/?? = ajoute)
echo.
set /p CONFIRM="Envoyer ces changements sur GitHub ? (o/n) : "
if /i not "%CONFIRM%"=="o" exit /b 0

set /p MSG="Message decrivant la modification (ex: suppression brouillons) : "
git commit -m "%MSG%"
git push

echo.
echo Termine.
pause
