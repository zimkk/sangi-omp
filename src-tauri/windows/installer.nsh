; Up to version 0.3 the app was called Sangi-omp and lived in a folder of that name. The new
; version takes its place: settings and sessions are kept, as they are stored elsewhere.
!ifndef OLDNAME
  !define OLDNAME "Sangi-omp"
!endif
!define OLDKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLDNAME}"

!macro FIND_OLD_COPY
  ReadRegStr $R8 HKCU "${OLDKEY}" "InstallLocation"
  ; It is written with quotes around it
  StrCpy $R7 $R8 1
  ${If} $R7 == '"'
    StrCpy $R8 $R8 -1 1
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro FIND_OLD_COPY
  ${If} $R8 != ""
    !insertmacro CheckIfAppIsRunning "$R8\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ${EndIf}
!macroend

; Only once the new version is in place
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro FIND_OLD_COPY
  ${If} $R8 != ""
  ${AndIf} ${FileExists} "$R8\uninstall.exe"
    ${If} ${FileExists} "$DESKTOP\${OLDNAME}.lnk"
      Call CreateOrUpdateDesktopShortcut
    ${EndIf}
    ${If} $R8 == $INSTDIR
      ; Installed over the old copy, so what is there now is the new version
      Delete "$DESKTOP\${OLDNAME}.lnk"
      Delete "$SMPROGRAMS\${OLDNAME}.lnk"
      DeleteRegKey HKCU "${OLDKEY}"
    ${Else}
      ; "_?=" makes the uninstaller run in place, so that this waits for it to finish
      ExecWait '"$R8\uninstall.exe" /S _?=$R8'
      Delete "$R8\uninstall.exe"
      RMDir "$R8"
    ${EndIf}
  ${EndIf}
!macroend
