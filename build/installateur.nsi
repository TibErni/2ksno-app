; Installateur de 2KSNO. Pour l'utilisateur courant seulement, sans droits d'administrateur.
; Lancé par scripts/construire-windows.mjs, qui donne VERSION, SOURCE (finit par « * »), ICONE et SORTIE.
; Il ne touche JAMAIS aux données, rangées dans %USERPROFILE%\2KSNO-App.
;   /S          sans fenêtre
;   /RELANCE    mise à jour demandée depuis l'application : la rouvre à la fin, même si ça a raté
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include WinVer.nsh
!include x64.nsh

!define NOM "2KSNO"
!define EXE "2KSNO.exe"
!define DOSSIER "$LOCALAPPDATA\Programs\2KSNO"
; L'ancienne version, gardée de côté le temps de copier la nouvelle : si ça rate, elle revient.
!define ANCIENNE "$LOCALAPPDATA\Programs\2KSNO.ancienne"
!define CLE "Software\Microsoft\Windows\CurrentVersion\Uninstall\2KSNO"
!define DEMARRAGE "Software\Microsoft\Windows\CurrentVersion\Run"
!define DEMARRAGE_ETAT "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

Var Relance ; 1 avec /RELANCE

Name "${NOM}"
OutFile "${SORTIE}"
RequestExecutionLevel user
InstallDir "${DOSSIER}"
BrandingText "${NOM} ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow
AllowSkipFiles off ; un fichier bloqué : réessayer ou annuler, jamais « ignorer » (application à moitié installée)

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1036 "ProductName" "${NOM}"
VIAddVersionKey /LANG=1036 "FileDescription" "Installation de ${NOM}"
VIAddVersionKey /LANG=1036 "CompanyName" "${NOM}"
VIAddVersionKey /LANG=1036 "LegalCopyright" "${NOM}"
VIAddVersionKey /LANG=1036 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1036 "ProductVersion" "${VERSION}"

!define MUI_ICON "${ICONE}"
!define MUI_UNICON "${ICONE}"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Installer ${NOM}"
!define MUI_WELCOMEPAGE_TEXT "Clique sur « Installer ». Ça prend moins d'une minute.$\r$\n$\r$\nSi ${NOM} est déjà installé, il est mis à jour et tu gardes toutes tes données."
!define MUI_FINISHPAGE_TITLE "${NOM} est installé"
!define MUI_FINISHPAGE_TEXT "Tu le retrouves sur le Bureau et dans le menu Démarrer."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Ouvrir ${NOM}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!define MUI_UNCONFIRMPAGE_TEXT_TOP "${NOM} va être retiré de cet ordinateur. Tes données (artistes, messages, sauvegardes) restent dans le dossier 2KSNO-App de ton compte."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

; Un .exe qui tourne ne s'ouvre pas en écriture : c'est le test le plus sûr. $R9 = 1 si l'application tourne.
!macro FONCTIONS un
Function ${un}Tourne
  StrCpy $R9 0
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    ClearErrors
    FileOpen $R8 "$INSTDIR\${EXE}" a
    ${If} ${Errors}
      StrCpy $R9 1
    ${Else}
      FileClose $R8
    ${EndIf}
  ${EndIf}
FunctionEnd

; Demande avant de fermer, ferme proprement, puis de force en dernier recours (Claude Code peut aussi utiliser 2KSNO.exe).
Function ${un}Fermer
  Call ${un}Tourne
  ${If} $R9 = 0
    Return
  ${EndIf}
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "${NOM} est ouvert.$\r$\nClique sur OK pour le fermer et continuer. Tes données ne risquent rien." /SD IDOK IDOK +2
  Quit
  ExecWait '"$INSTDIR\${EXE}" --quitter'
  ${For} $R7 1 20
    Sleep 250
    Call ${un}Tourne
    ${If} $R9 = 0
      Return
    ${EndIf}
  ${Next}
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM ${EXE}'
  Pop $R8
  ${For} $R7 1 20
    Sleep 250
    Call ${un}Tourne
    ${If} $R9 = 0
      Return
    ${EndIf}
  ${Next}
  MessageBox MB_OK|MB_ICONSTOP "${NOM} n'a pas pu être fermé. Redémarre l'ordinateur, puis recommence." /SD IDOK
  ${If} $Relance = 1
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
  SetErrorLevel 1
  Quit
FunctionEnd
!macroend
!insertmacro FONCTIONS ""
!insertmacro FONCTIONS "un."

Function .onInit
  StrCpy $Relance 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/RELANCE" $R1
  ${IfNot} ${Errors}
    StrCpy $Relance 1
  ${EndIf}
  ; Double-clic impatient : un seul installateur à la fois.
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "2KSNO-Installation") p .r1 ?e'
  Pop $R0
  ${If} $R0 = 183
    MessageBox MB_OK|MB_ICONINFORMATION "L'installation de ${NOM} est déjà ouverte." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  ; Toujours au même endroit : c'est ce dossier, et lui seul, que la mise à jour et la désinstallation vident.
  StrCpy $INSTDIR "${DOSSIER}"
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "${NOM} a besoin de Windows 10 ou 11, en 64 bits." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
FunctionEnd

Function .onInstSuccess
  ${If} $Relance = 1
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

; Met l'ancienne version de côté, en entier. Un seul fichier tenu par un antivirus empêche de renommer : on réessaie 10 s.
; Si ça ne passe pas, on s'arrête AVANT d'effacer : l'ancienne version reste telle quelle, et se rouvre.
Function MettreDeCote
  ${For} $R7 1 20
    RMDir /r "${ANCIENNE}"
    ${IfNot} ${FileExists} "${ANCIENNE}\*.*"
      ClearErrors
      Rename "$INSTDIR" "${ANCIENNE}"
      ${IfNot} ${Errors}
        Return
      ${EndIf}
    ${EndIf}
    Sleep 500
  ${Next}
  MessageBox MB_OK|MB_ICONSTOP "Un autre programme utilise les fichiers de ${NOM} (souvent l'antivirus). Rien n'a changé.$\r$\nRedémarre l'ordinateur, puis recommence." /SD IDOK
  ${If} $Relance = 1
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
  SetErrorLevel 1
  Quit
FunctionEnd

; Un fichier n'a pas pu être copié (disque plein, antivirus) : l'ancienne version revient, en entier. Là aussi, on réessaie 10 s.
Function .onInstFailed
  SetOutPath "$TEMP"
  ${For} $R7 1 20
    ${IfNot} ${FileExists} "${ANCIENNE}\${EXE}"
      ${ExitFor}
    ${EndIf}
    RMDir /r "$INSTDIR"
    Rename "${ANCIENNE}" "$INSTDIR"
    ${If} ${FileExists} "${ANCIENNE}\${EXE}"
      Sleep 500
    ${EndIf}
  ${Next}
  ${If} ${FileExists} "${ANCIENNE}\${EXE}"
    MessageBox MB_OK|MB_ICONSTOP "${NOM} n'a pas pu être remis en place. Redémarre l'ordinateur, puis relance cette installation. Tes données ne risquent rien." /SD IDOK
    Return ; surtout pas rouvrir un mélange des deux versions
  ${EndIf}
  ${If} $Relance = 1
  ${AndIf} ${FileExists} "$INSTDIR\${EXE}"
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

Function un.onInit
  StrCpy $INSTDIR "${DOSSIER}"
FunctionEnd

Section "${NOM}"
  SetShellVarContext current
  Call Fermer
  SetOutPath "$TEMP" ; un dossier où l'on se trouve ne se renomme pas
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    Call MettreDeCote
  ${EndIf}
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}"
  RMDir /r "${ANCIENNE}"
  WriteUninstaller "$INSTDIR\Desinstaller.exe"

  ${If} $Relance = 0 ; une mise à jour ne remet pas un raccourci que Sno a jeté
    CreateShortcut "$DESKTOP\${NOM}.lnk" "$INSTDIR\${EXE}"
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${NOM}.lnk" "$INSTDIR\${EXE}"

  WriteRegStr HKCU "${CLE}" "DisplayName" "${NOM}"
  WriteRegStr HKCU "${CLE}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${CLE}" "Publisher" "${NOM}"
  WriteRegStr HKCU "${CLE}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${CLE}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${CLE}" "UninstallString" '"$INSTDIR\Desinstaller.exe"'
  WriteRegStr HKCU "${CLE}" "QuietUninstallString" '"$INSTDIR\Desinstaller.exe" /S'
  WriteRegDWORD HKCU "${CLE}" "NoModify" 1
  WriteRegDWORD HKCU "${CLE}" "NoRepair" 1
  SectionGetSize 0 $R0
  WriteRegDWORD HKCU "${CLE}" "EstimatedSize" $R0
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Call un.Fermer
  SetOutPath "$TEMP"
  Delete "$DESKTOP\${NOM}.lnk"
  Delete "$SMPROGRAMS\${NOM}.lnk"
  RMDir /r "$INSTDIR"
  RMDir /r "${ANCIENNE}"
  DeleteRegKey HKCU "${CLE}"
  DeleteRegValue HKCU "${DEMARRAGE}" "${NOM}"
  DeleteRegValue HKCU "${DEMARRAGE_ETAT}" "${NOM}"
SectionEnd
