; 자소서랍 설치 파일. packaging/build.ps1이 필요한 값을 넘겨 컴파일한다.
#ifndef LocalRoot
  #define LocalRoot "{localappdata}"
  #define Desktop "{userdesktop}"
  #define Startup "{userstartup}"
  #define Programs "{userprograms}"
  #define RegKey "yes"
#endif
; 1.4.0까지의 폴더. 글과 설정은 복사해 이어 쓰고, 새 프로그램이 켜진 뒤 old-name.js가 정리한다.
#define OldApp LocalRoot + "\Programs\Jasoseol"
#define OldData LocalRoot + "\Jasoseol"

[Setup]
AppId={{6B0C2F53-7C0B-4E0B-9B53-0E4B6D0F4321}
AppName=자소서랍
AppVersion={#Version}
AppVerName=자소서랍 {#Version}
AppPublisher=배기찬
AppPublisherURL=https://github.com/baggychani/Jasoseorab
VersionInfoVersion={#Version}
DefaultDirName={#LocalRoot}\Programs\Jasoseorab
UsePreviousAppDir=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CreateUninstallRegKey={#RegKey}
UninstallDisplayIcon={app}\public\app-3.ico
SetupIconFile={#Stage}\public\app-3.ico
WizardStyle=modern
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyMemo=yes
DisableReadyPage=yes
DisableFinishedPage=yes
CloseApplications=no
RestartApplications=no
Compression={#Pack}
SolidCompression=yes
OutputDir={#Output}
OutputBaseFilename=Jasoseorab-Setup-{#Version}

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Files]
Source: "prepare.ps1"; Flags: dontcopy
Source: "{#Stage}\update-recovery.js"; Flags: dontcopy
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{#Desktop}\자소서랍"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" launch.ps1"; WorkingDir: "{app}"; IconFilename: "{app}\public\app-3.ico"
Name: "{#Programs}\자소서랍"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" launch.ps1"; WorkingDir: "{app}"; IconFilename: "{app}\public\app-3.ico"
Name: "{#Startup}\자소서랍 서버"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" keep-alive.ps1"; WorkingDir: "{app}"; IconFilename: "{app}\public\app-3.ico"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" launch.ps1 -NewWindow"; WorkingDir: "{app}"; Flags: nowait; Check: not IsUpdate
Filename: "{sys}\wscript.exe"; Parameters: """{app}\hidden.vbs"" keep-alive.ps1"; WorkingDir: "{app}"; Flags: nowait; Check: IsUpdate

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\stop.ps1"""; Flags: runhidden; RunOnceId: "StopJasoseorab"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\logs"
Type: filesandordirs; Name: "{#LocalRoot}\Jasoseorab\updates"

[Code]
var
  Previous: String;
  OldLinks: TArrayOfString;
  Installed: Boolean;
  Saved: Boolean;

function Recovery(Mode: String): Boolean;
var
  Node, Staged: String;
  Code: Integer;
begin
  // ExtractTemporaryFiles는 {app}을 풀지 않고 그 이름의 폴더를 만든다.
  Staged := ExpandConstant('{tmp}\') + '{app}';
  Node := ExpandConstant('{app}\runtime\node.exe');
  if (Mode = 'adopt') or (Mode = 'verify') then Node := Staged + '\runtime\node.exe';
  if Mode = 'restore' then Node := ExpandConstant('{#LocalRoot}\Jasoseorab\rollback\program\runtime\node.exe');
  if Mode = 'abandon' then Node := ExpandConstant('{#OldApp}\runtime\node.exe');
  Result := Exec(Node, '"' + ExpandConstant('{tmp}\update-recovery.js') + '" ' + Mode +
    ' "' + ExpandConstant('{app}') + '" "' + ExpandConstant('{#LocalRoot}\Jasoseorab') + '" "v{#Version}" "' + ExpandConstant('{#OldData}') + '" "' + Staged + '"',
    ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

// 임시 폴더에 푼 새 버전으로 먼저 확인하고, 정상일 때만 설치를 시작한다.
// [Files]의 AfterInstall에서 낸 오류로는 Inno Setup이 설치를 멈추지 않는다.
function VerifyVersion: String;
begin
  Result := '';
  try
    ExtractTemporaryFiles('{app}\*');
    if not Recovery('adopt') then
      Result := '쓰던 글과 설정을 새 폴더로 옮기지 못해 설치를 중단했습니다.'
    else if not Recovery('verify') then
      Result := '새 버전의 실행과 지원서 읽기를 확인하지 못해 설치를 중단했습니다.';
  except
    Result := '설치 파일을 풀지 못해 설치를 중단했습니다. ' + GetExceptionMessage;
  end;
end;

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
  ExtractTemporaryFile('update-recovery.js');
  ResultFile := ExpandConstant('{tmp}\result.txt');
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\prepare.ps1') + '"' +
    ' -App "' + ExpandConstant('{app}') + '"' +
    ' -Data "' + ExpandConstant('{#LocalRoot}\Jasoseorab') + '"' +
    ' -OldApp "' + ExpandConstant('{#OldApp}') + '"' +
    ' -OldData "' + ExpandConstant('{#OldData}') + '"' +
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
    if FileExists(ExpandConstant('{app}\installed.json')) then begin
      Saved := Recovery('save');
      if not Saved then Result := '이전 버전 복구본을 만들 수 없어 설치를 중단했습니다.';
    end;
    if Result = '' then Result := VerifyVersion;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  I: Integer;
begin
  if CurStep = ssPostInstall then begin
    if Saved and not Recovery('finish') then
      Log('업데이트 복구본을 정리하지 못했습니다.');
    Installed := True;
    // 옛 설치본을 가리키던 바로가기만 지운다. 같은 이름은 이미 새 바로가기로 바뀌었다.
    for I := 1 to GetArrayLength(OldLinks) - 1 do
      if (CompareText(OldLinks[I], ExpandConstant('{#Startup}\자소서랍 서버.lnk')) <> 0) and
         (CompareText(OldLinks[I], ExpandConstant('{#Desktop}\자소서랍.lnk')) <> 0) then
        DeleteFile(OldLinks[I]);
    // 옛 이름의 바로가기. 설치가 끝난 뒤에 지워야 도중에 실패해도 쓰던 바로가기가 남는다.
    DeleteFile(ExpandConstant('{#Desktop}\자소설.lnk'));
    DeleteFile(ExpandConstant('{#Programs}\자소설.lnk'));
    DeleteFile(ExpandConstant('{#Startup}\자소설 서버.lnk'));
  end;
end;

procedure DeinitializeSetup;
var
  Code: Integer;
begin
  // 복사 도중 실패하면 쓰던 자소서랍을 다시 켠다.
  if Installed then Exit;
  if Saved then begin
    if not Recovery('restore') then begin
      Log('이전 버전을 복구하지 못했습니다. 복구본을 보존합니다.');
      Exit;
    end;
    Previous := ExpandConstant('{app}');
  end else if (Previous <> '') and (CompareText(Previous, ExpandConstant('{#OldApp}')) = 0) then begin
    if not Recovery('abandon') then Log('복사하던 자료를 정리하지 못했습니다. 다음 설치에서 다시 복사합니다.');
  end;
  if Previous = '' then Exit;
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
      ExpandConstant('{#LocalRoot}\Jasoseorab'), mbInformation, MB_OK);
end;
