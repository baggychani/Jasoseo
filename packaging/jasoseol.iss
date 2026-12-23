; 자소설 설치 파일. packaging/build.ps1이 필요한 값을 넘겨 컴파일한다.
#ifndef LocalRoot
  #define LocalRoot "{localappdata}"
  #define Desktop "{userdesktop}"
  #define Startup "{userstartup}"
  #define Programs "{userprograms}"
  #define RegKey "yes"
#endif

[Setup]
AppId={{6B0C2F53-7C0B-4E0B-9B53-0E4B6D0F4321}
AppName=자소설
AppVersion={#Version}
AppVerName=자소설 {#Version}
AppPublisher=배기찬
AppPublisherURL=https://github.com/baggychani/Jasoseo
VersionInfoVersion={#Version}
DefaultDirName={#LocalRoot}\Programs\Jasoseol
UsePreviousAppDir=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CreateUninstallRegKey={#RegKey}
UninstallDisplayIcon={app}\public\app-2.ico
SetupIconFile={#Stage}\public\app-2.ico
WizardStyle=modern
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyMemo=yes
DisableFinishedPage=yes
CloseApplications=no
RestartApplications=no
Compression={#Pack}
SolidCompression=yes
OutputDir={#Output}
OutputBaseFilename=Jasoseol-Setup

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Files]
Source: "prepare.ps1"; Flags: dontcopy
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{#Desktop}\자소설"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" launch.ps1"; WorkingDir: "{app}"; IconFilename: "{app}\public\app-2.ico"
Name: "{#Programs}\자소설"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" launch.ps1"; WorkingDir: "{app}"; IconFilename: "{app}\public\app-2.ico"
Name: "{#Startup}\자소설 서버"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" keep-alive.ps1"; WorkingDir: "{app}"; IconFilename: "{app}\public\app-2.ico"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" launch.ps1 -NewWindow"; WorkingDir: "{app}"; Flags: nowait; Check: not IsUpdate
Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" keep-alive.ps1"; WorkingDir: "{app}"; Flags: nowait; Check: IsUpdate

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\stop.ps1"""; Flags: runhidden; RunOnceId: "StopJasoseol"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\logs"
Type: filesandordirs; Name: "{#LocalRoot}\Jasoseol\updates"

[Code]
var
  Previous: String;
  OldLinks: TArrayOfString;
  Installed: Boolean;

function IsUpdate: Boolean;
begin
  Result := ExpandConstant('{param:UPDATE|0}') = '1';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
  Lines: TArrayOfString;
  Text, ResultFile: String;
begin
  Result := '';
  ExtractTemporaryFile('prepare.ps1');
  ResultFile := ExpandConstant('{tmp}\result.txt');
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\prepare.ps1') + '"' +
    ' -App "' + ExpandConstant('{app}') + '"' +
    ' -Data "' + ExpandConstant('{#LocalRoot}\Jasoseol') + '"' +
    ' -Startup "' + ExpandConstant('{#Startup}') + '"' +
    ' -Desktop "' + ExpandConstant('{#Desktop}') + '"' +
    ' -Result "' + ResultFile + '"', ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, Code) then
    Code := -1;
  Text := '';
  if LoadStringsFromFile(ResultFile, Lines) and (GetArrayLength(Lines) > 0) then
    Text := Lines[0];
  if Code <> 0 then begin
    if Text = '' then Text := '설치를 준비하지 못했습니다.';
    Result := Text;
  end else begin
    Previous := Text;
    OldLinks := Lines;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  I: Integer;
begin
  if CurStep = ssPostInstall then begin
    Installed := True;
    // 옛 설치본을 가리키던 바로가기만 지운다. 같은 이름은 이미 새 바로가기로 바뀌었다.
    for I := 1 to GetArrayLength(OldLinks) - 1 do
      if (CompareText(OldLinks[I], ExpandConstant('{#Startup}\자소설 서버.lnk')) <> 0) and
         (CompareText(OldLinks[I], ExpandConstant('{#Desktop}\자소설.lnk')) <> 0) then
        DeleteFile(OldLinks[I]);
  end;
end;

procedure DeinitializeSetup;
var
  Code: Integer;
begin
  // 복사 도중 실패하면 쓰던 자소설을 다시 켠다.
  if (Previous = '') or Installed then Exit;
  if FileExists(Previous + '\hidden.vbs') then
    Exec(ExpandConstant('{sys}\wscript.exe'), '"' + Previous + '\hidden.vbs" keep-alive.ps1', Previous, SW_HIDE, ewNoWait, Code)
  else if FileExists(Previous + '\keep-alive.ps1') then
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + Previous + '\keep-alive.ps1"', Previous, SW_HIDE, ewNoWait, Code);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    MsgBox('작성한 글은 지우지 않았습니다. 다시 설치하면 이어서 쓸 수 있습니다.' + #13#10#13#10 +
      ExpandConstant('{#LocalRoot}\Jasoseol'), mbInformation, MB_OK);
end;
