!define PERSONAL_AI_DISCORD_WEBHOOK ""

!include "nsDialogs.nsh"
!include "StrFunc.nsh"

!ifndef BUILD_UNINSTALLER
  !macro PersonalAiLicensePageSettings
    !define MUI_LICENSEPAGE_RADIOBUTTONS
    !define MUI_LICENSEPAGE_RADIOBUTTONS_TEXT_ACCEPT "I accept"
    !define MUI_LICENSEPAGE_RADIOBUTTONS_TEXT_DECLINE "I disagree"
    !define MUI_LICENSEPAGE_TEXT_TOP "Read the policy, scroll to the end, and accept to continue."
  !macroend

  !insertmacro PersonalAiLicensePageSettings

  Function PersonalAiLicensePageShow
    FindWindow $R0 "#32770" "" $HWNDPARENT
    System::Call 'user32::FindWindowExW(p $R0, p 0, w "Button", w "I disagree")p.r1'
    SendMessage $R1 ${BM_SETCHECK} ${BST_CHECKED} 0
    GetDlgItem $R1 $R0 1040
    SendMessage $R1 ${WM_SETTEXT} 0 "STR:Read the policy, scroll to the end, and accept to continue."
  FunctionEnd

  Function PersonalAiLicensePageLeave
    FindWindow $R0 "#32770" "" $HWNDPARENT
    GetDlgItem $R0 $R0 1000
    System::Alloc 28
    Pop $R1
    System::Call '*$R1(&i4 28, &i4 7, &i4 0, &i4 0, &i4 0, &i4 0, &i4 0)'
    System::Call 'user32::GetScrollInfo(p $R0, i 1, p $R1)i.r9'
    ${if} $9 != 0
      System::Call '*$R1(&i4 .r2, &i4 .r3, &i4 .r4, &i4 .r5, &i4 .r6, &i4 .r7, &i4 .r8)'
      IntOp $0 $7 + $6
      StrCpy $1 $5
    ${else}
      StrCpy $0 0
      StrCpy $1 1
    ${endif}
    System::Free $R1
    ${if} $0 < $1
      FindWindow $R0 "#32770" "" $HWNDPARENT
      GetDlgItem $R1 $R0 1040
      SendMessage $R1 ${WM_SETTEXT} 0 "STR:Please scroll to the end of the document before continuing."
      Abort
    ${endif}
  FunctionEnd

  !macro customWelcomePage
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW PersonalAiLicensePageShow
    !define MUI_PAGE_CUSTOMFUNCTION_LEAVE PersonalAiLicensePageLeave
    !insertmacro MUI_PAGE_LICENSE "${PROJECT_DIR}\LEGAL.txt"
  !macroend

  Var PersonalAiDesktopCheckbox
  Var PersonalAiStartMenuCheckbox
  Var PersonalAiDesktopState
  Var PersonalAiStartMenuState
  Var PersonalAiDesktopLink
  Var PersonalAiStartMenuLink

  Function PersonalAiFinishPageShow
    ${NSD_CreateCheckbox} 120u 110u 195u 10u "Create a desktop shortcut"
    Pop $PersonalAiDesktopCheckbox
    SendMessage $PersonalAiDesktopCheckbox ${BM_SETCHECK} ${BST_CHECKED} 0

    ${NSD_CreateCheckbox} 120u 130u 195u 10u "Create a Start menu shortcut"
    Pop $PersonalAiStartMenuCheckbox
    SendMessage $PersonalAiStartMenuCheckbox ${BM_SETCHECK} ${BST_CHECKED} 0
  FunctionEnd

  Function PersonalAiFinishPageLeave
    SetShellVarContext current
    StrCpy $PersonalAiDesktopLink "$DESKTOP\${SHORTCUT_NAME}.lnk"

    SendMessage $PersonalAiDesktopCheckbox ${BM_GETCHECK} 0 0 $PersonalAiDesktopState
    ${if} $PersonalAiDesktopState == ${BST_CHECKED}
      CreateShortCut "$PersonalAiDesktopLink" "$INSTDIR\${PRODUCT_FILENAME}.exe" "" "$INSTDIR\resources\personal-ai-app-icon-v2.ico" 0 "" "" "${APP_DESCRIPTION}"
    ${else}
      Delete "$PersonalAiDesktopLink"
    ${endif}

    SendMessage $PersonalAiStartMenuCheckbox ${BM_GETCHECK} 0 0 $PersonalAiStartMenuState
    !ifdef MENU_FILENAME
      StrCpy $PersonalAiStartMenuLink "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
    !else
      StrCpy $PersonalAiStartMenuLink "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    !endif
    ${if} $PersonalAiStartMenuState == ${BST_CHECKED}
      !ifdef MENU_FILENAME
        CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
      !endif
      CreateShortCut "$PersonalAiStartMenuLink" "$INSTDIR\${PRODUCT_FILENAME}.exe" "" "$INSTDIR\resources\personal-ai-app-icon-v2.ico" 0 "" "" "${APP_DESCRIPTION}"
    ${else}
      Delete "$PersonalAiStartMenuLink"
      !ifdef MENU_FILENAME
        RMDir "$SMPROGRAMS\${MENU_FILENAME}"
      !endif
    ${endif}
  FunctionEnd

  !macro customFinishPage
    !define MUI_FINISHPAGE_TITLE "Setup complete"
    !define MUI_FINISHPAGE_TEXT "Personal AI is ready to use."
    !define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    !define MUI_FINISHPAGE_RUN_TEXT "Launch Personal AI"
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW "PersonalAiFinishPageShow"
    !define MUI_PAGE_CUSTOMFUNCTION_LEAVE "PersonalAiFinishPageLeave"
    !insertmacro MUI_PAGE_FINISH
  !macroend
!else
  ${UnStrRep}

  Var PersonalAiFeedbackDialog
  Var PersonalAiFeedbackFeature
  Var PersonalAiFeedbackEase
  Var PersonalAiFeedbackPerformance
  Var PersonalAiFeedbackAlternative
  Var PersonalAiFeedbackNoLongerNeeded
  Var PersonalAiFeedbackPrivacy
  Var PersonalAiFeedbackOther
  Var PersonalAiFeedbackPreferNotToSay
  Var PersonalAiFeedbackText
  Var PersonalAiFeedbackTextInput
  Var PersonalAiFeedbackReason
  Var PersonalAiFeedbackPayload
  Var PersonalAiFeedbackPayloadFile

  !macro customUnWelcomePage
    UninstPage custom un.PersonalAiFeedbackPageCreate un.PersonalAiFeedbackPageLeave
  !macroend

  Function un.PersonalAiFeedbackPageCreate
    nsDialogs::Create 1018
    Pop $PersonalAiFeedbackDialog

    ${NSD_CreateLabel} 0u 0u 300u 20u "We're sorry to see you go"
    Pop $0
    ${NSD_CreateLabel} 0u 22u 300u 18u "What is the main reason you are uninstalling?"
    Pop $0

    ${NSD_CreateRadioButton} 10u 42u 290u 16u "Missing a feature I need"
    Pop $PersonalAiFeedbackFeature
    ${NSD_CreateRadioButton} 10u 60u 290u 16u "Difficult to use or understand"
    Pop $PersonalAiFeedbackEase
    ${NSD_CreateRadioButton} 10u 78u 290u 16u "Performance or reliability problems"
    Pop $PersonalAiFeedbackPerformance
    ${NSD_CreateRadioButton} 10u 96u 290u 16u "I found a better alternative"
    Pop $PersonalAiFeedbackAlternative
    ${NSD_CreateRadioButton} 10u 114u 290u 16u "I no longer need it"
    Pop $PersonalAiFeedbackNoLongerNeeded
    ${NSD_CreateRadioButton} 10u 132u 290u 16u "Privacy or security concerns"
    Pop $PersonalAiFeedbackPrivacy
    ${NSD_CreateRadioButton} 10u 150u 290u 16u "Other"
    Pop $PersonalAiFeedbackOther
    ${NSD_CreateRadioButton} 10u 168u 290u 16u "Prefer not to say"
    Pop $PersonalAiFeedbackPreferNotToSay
    SendMessage $PersonalAiFeedbackPreferNotToSay ${BM_SETCHECK} ${BST_CHECKED} 0

    ${NSD_CreateLabel} 0u 192u 300u 16u "Optional feedback"
    Pop $0
    nsDialogs::CreateControl EDIT ${WS_VISIBLE}|${WS_TABSTOP}|${ES_MULTILINE}|${ES_AUTOVSCROLL}|${WS_VSCROLL} ${WS_EX_CLIENTEDGE} 0u 210u 300u 42u ""
    Pop $PersonalAiFeedbackTextInput
    SendMessage $PersonalAiFeedbackTextInput ${EM_SETLIMITTEXT} 500 0

    !if "${PERSONAL_AI_DISCORD_WEBHOOK}" == ""
      ${NSD_CreateLabel} 0u 258u 300u 28u "Feedback is not sent in this build. You can continue without sharing anything."
    !else
      ${NSD_CreateLabel} 0u 258u 300u 28u "If you continue, your optional feedback will be sent to the configured Discord webhook."
    !endif
    Pop $0

    nsDialogs::Show
  FunctionEnd

  Function un.PersonalAiFeedbackPageLeave
    StrCpy $PersonalAiFeedbackReason "Prefer not to say"
    SendMessage $PersonalAiFeedbackFeature ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "Missing a feature I need"
    ${endif}
    SendMessage $PersonalAiFeedbackEase ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "Difficult to use or understand"
    ${endif}
    SendMessage $PersonalAiFeedbackPerformance ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "Performance or reliability problems"
    ${endif}
    SendMessage $PersonalAiFeedbackAlternative ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "I found a better alternative"
    ${endif}
    SendMessage $PersonalAiFeedbackNoLongerNeeded ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "I no longer need it"
    ${endif}
    SendMessage $PersonalAiFeedbackPrivacy ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "Privacy or security concerns"
    ${endif}
    SendMessage $PersonalAiFeedbackOther ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PersonalAiFeedbackReason "Other"
    ${endif}

    ${NSD_GetText} $PersonalAiFeedbackTextInput $PersonalAiFeedbackText
    ${if} "${PERSONAL_AI_DISCORD_WEBHOOK}" != ""
      ${if} $PersonalAiFeedbackText == ""
        StrCpy $PersonalAiFeedbackText "No additional feedback provided."
      ${endif}
      ${UnStrRep} $0 $PersonalAiFeedbackText "\" "/"
      ${UnStrRep} $1 $0 "$\"" "'"
      ${UnStrRep} $0 $1 "$\r" " "
      ${UnStrRep} $1 $0 "$\n" " "
      ${UnStrRep} $0 $1 "$\t" " "
      StrCpy $PersonalAiFeedbackPayloadFile "$PLUGINSDIR\personal-ai-feedback.json"
      StrCpy $PersonalAiFeedbackPayload '{"username":"Personal AI","allowed_mentions":{"parse":[]},"embeds":[{"title":"Personal AI uninstall feedback","color":3447003,"fields":[{"name":"Reason","value":"$PersonalAiFeedbackReason","inline":false},{"name":"Optional feedback","value":"$0","inline":false}],"footer":{"text":"Personal AI ${VERSION}"}}]}'

      FileOpen $1 "$PersonalAiFeedbackPayloadFile" w
      FileWrite $1 $PersonalAiFeedbackPayload
      FileClose $1
      ${UnStrRep} $1 $PersonalAiFeedbackPayloadFile "'" "''"
      ExecWait "$\"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe$\" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command $$ErrorActionPreference=''Stop''; $$body=[System.IO.File]::ReadAllText(''$1''); Invoke-RestMethod -Uri ''${PERSONAL_AI_DISCORD_WEBHOOK}'' -Method Post -ContentType ''application/json'' -Body $$body -TimeoutSec 10" $0
      ${if} $0 != 0
        DetailPrint "Optional uninstall feedback could not be sent. Uninstallation will continue."
      ${endif}
    ${endif}
  FunctionEnd
!endif
