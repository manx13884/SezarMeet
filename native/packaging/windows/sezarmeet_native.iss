; SezarMeet Native (Rust + Flutter) — Inno Setup 6 Installer Script
; Built via CI: iscc /DAppVersion=4.1.0 /DSourceDir=... /DOutputDir=... native\packaging\windows\sezarmeet_native.iss

#ifndef AppVersion
  #define AppVersion "4.1.0"
#endif

#ifndef SourceDir
  #define SourceDir "..\..\flutter_app\build\windows\x64\runner\Release"
#endif

#ifndef OutputDir
  #define OutputDir "..\..\..\dist"
#endif

#ifndef IconPath
  #define IconPath "..\..\..\desktop\build\icon.ico"
#endif

[Setup]
AppId={{8E9D3B2A-4C71-4F6E-9A55-7B12C3E4F890}
AppName=SezarMeet Native
AppVersion={#AppVersion}
AppVerName=SezarMeet Native {#AppVersion}
AppPublisher=SezarMeet
AppPublisherURL=https://github.com/manx13884/SezarMeet
AppSupportURL=https://github.com/manx13884/SezarMeet/issues
DefaultDirName={autopf}\SezarMeet Native
DefaultGroupName=SezarMeet Native
AllowNoIcons=yes
OutputDir={#OutputDir}
OutputBaseFilename=SezarMeet-native-{#AppVersion}-x64-Setup
SetupIconFile={#IconPath}
UninstallDisplayIcon={app}\sezarmeet_app.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
CloseApplications=yes
DisableProgramGroupPage=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce
Name: "deeplink"; Description: "Register sezarmeet:// invite link handler"; GroupDescription: "Integration:"; Flags: checkedonce

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\SezarMeet Native"; Filename: "{app}\sezarmeet_app.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\SezarMeet Native"; Filename: "{app}\sezarmeet_app.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
; Register sezarmeet:// custom URI protocol for current user (works without admin rights)
Root: HKCU; Subkey: "Software\Classes\sezarmeet"; ValueType: string; ValueData: "URL:SezarMeet Invite Protocol"; Flags: uninsdeletekey; Tasks: deeplink
Root: HKCU; Subkey: "Software\Classes\sezarmeet"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""; Tasks: deeplink
Root: HKCU; Subkey: "Software\Classes\sezarmeet\DefaultIcon"; ValueType: string; ValueData: "{app}\sezarmeet_app.exe,0"; Tasks: deeplink
Root: HKCU; Subkey: "Software\Classes\sezarmeet\shell\open\command"; ValueType: string; ValueData: """{app}\sezarmeet_app.exe"" ""%1"""; Tasks: deeplink

[Run]
Filename: "{app}\sezarmeet_app.exe"; Description: "{cm:LaunchProgram,SezarMeet Native}"; Flags: nowait postinstall skipifsilent
