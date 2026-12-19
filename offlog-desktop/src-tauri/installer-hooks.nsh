; Offlog's installer wording, in place of NSIS's stock text.
;
; Tauri includes this file above every page macro, so these MUI defines are
; picked up by the matching page. Keep the text ASCII: NSIS reads an include
; without a BOM as the system codepage, which mangles anything else.
; Tauri's own strings (the desktop-shortcut checkbox, the uninstaller's
; delete-data checkbox, the app-is-open prompts) live in
; installer-english.nsh instead.

!define MUI_WELCOMEPAGE_TITLE "Install Offlog"
!define MUI_WELCOMEPAGE_TEXT "A calm task manager that keeps your tasks on this PC. No account, no cloud.$\r$\n$\r$\nOfflog installs just for you, with no administrator rights needed.$\r$\n$\r$\nClick Next to continue."

!define MUI_DIRECTORYPAGE_TEXT_TOP "Offlog will be installed in this folder. You can keep it as it is."

!define MUI_FINISHPAGE_TITLE "Offlog is installed"
!define MUI_FINISHPAGE_TEXT "Offlog lives in the system tray. Press Ctrl+Alt+O to open it from anywhere.$\r$\n$\r$\nTo sync your phone, open Settings > Sync."
!define MUI_FINISHPAGE_RUN_TEXT "Open Offlog now"

!define MUI_UNCONFIRMPAGE_TEXT_TOP "Offlog will be removed from this PC. Your tasks stay on this PC unless you tick the box below."

; The headings and status lines come from MUI's language file, which sets a
; string only when it isn't defined yet, so defining it here first wins.
; The buttons (Next, Back, Install, Browse) and the disk-space labels stay
; stock: they are the standard Windows installer vocabulary.
!define MUI_TEXT_DIRECTORY_TITLE "Choose a folder"
!define MUI_TEXT_DIRECTORY_SUBTITLE "Where Offlog will be installed."
!define MUI_TEXT_INSTALLING_TITLE "Installing"
!define MUI_TEXT_INSTALLING_SUBTITLE "Installing Offlog. This takes a few seconds."
!define MUI_TEXT_FINISH_TITLE "Done"
!define MUI_TEXT_FINISH_SUBTITLE "Offlog is installed."
!define MUI_TEXT_ABORT_TITLE "Not installed"
!define MUI_TEXT_ABORT_SUBTITLE "Setup stopped before Offlog was installed."

!define MUI_UNTEXT_CONFIRM_TITLE "Uninstall Offlog"
!define MUI_UNTEXT_CONFIRM_SUBTITLE "Remove Offlog from this PC."
!define MUI_UNTEXT_UNINSTALLING_TITLE "Uninstalling"
!define MUI_UNTEXT_UNINSTALLING_SUBTITLE "Removing Offlog. This takes a few seconds."
!define MUI_UNTEXT_FINISH_TITLE "Done"
!define MUI_UNTEXT_FINISH_SUBTITLE "Offlog is removed from this PC."
!define MUI_UNTEXT_ABORT_TITLE "Not uninstalled"
!define MUI_UNTEXT_ABORT_SUBTITLE "Offlog is still installed."

; Windows' Uninstall button opens Offlog's own window (setup/) where it was
; bundled; scripts still get the plain uninstaller. It must stay in $INSTDIR:
; Tauri reads the install folder back from this value.
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$INSTDIR\offlog-setup.exe"
    WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\offlog-setup.exe$\""
    WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"
  ${EndIf}
!macroend

; A third box on the finish page, "Start Offlog with Windows". It writes the
; same per-user Run entry as the tray's switch (autostart.rs: the app's name,
; its path and --minimized). Ticked on a first install; on a PC where Offlog
; has run before (its data folder exists) it shows the current choice, and an
; entry already there is only repointed, so one turned off in Task Manager
; stays off. Updates run passive and skip this page. The functions live in
; the macro because this file is read before PRODUCTNAME exists.
!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW OfflogFinishShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE OfflogFinishLeave
  Var OfflogLoginBox
  Function OfflogFinishShow
    ${NSD_CreateCheckbox} 120u 150u 195u 10u "Start Offlog with Windows"
    Pop $OfflogLoginBox
    SetCtlColors $OfflogLoginBox "" "ffffff"
    ${IfNot} ${FileExists} "$LOCALAPPDATA\${BUNDLEID}\*.*"
      ${NSD_Check} $OfflogLoginBox
    ${Else}
      ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
      ${If} $0 != ""
        ${NSD_Check} $OfflogLoginBox
      ${EndIf}
    ${EndIf}
  FunctionEnd
  Function OfflogFinishLeave
    ${NSD_GetState} $OfflogLoginBox $0
    ${If} $0 == ${BST_CHECKED}
      ReadRegStr $1 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
      WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe" --minimized'
      ${If} $1 == ""
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
      ${EndIf}
    ${Else}
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    ${EndIf}
  FunctionEnd
!macroend
