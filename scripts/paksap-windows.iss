; Self-contained desktop client. Leave WebView2's local profile in place.
[Setup]
AppId=com.paksap.desktop
AppName=PAKSAP
AppVersion={#Build}
DefaultDirName={localappdata}\Programs\PAKSAP
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
DisableProgramGroupPage=yes
DisableDirPage=yes
OutputDir=..
OutputBaseFilename=paksap-setup
SetupIconFile=..\windows\Paksap.Desktop\paksap.ico
UninstallDisplayIcon={app}\PAKSAP.exe
WizardStyle=modern
Compression=lzma2/fast
CloseApplications=yes
RestartApplications=no

[Files]
Source: "..\windows\publish\*"; DestDir: "{app}"; Excludes: "*.pdb"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{userprograms}\PAKSAP"; Filename: "{app}\PAKSAP.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\PAKSAP.exe"; Description: "Open PAKSAP"; Flags: nowait postinstall skipifsilent
