; NetPlus 0.1.0-beta.1 standalone internal-evaluation installer (Inno Setup 7).
;
; This installer is intentionally self-contained:
;   * portable Node.js runtime
;   * compiled API + portal
;   * production node_modules
;   * PostgreSQL 16 binaries and an isolated database cluster
;   * Caddy (optional private-LAN HTTPS), WinSW service wrappers
;   * interactive host-agent launcher for the signed-in Windows user
;
; It is UNSIGNED and intended for a trusted internal evaluation machine only.
; Build with installer/windows/build-installers.ps1 -Beta.

#define AppName "NetPlus"
#define AppVersion "0.1.0-beta.1"
#define AppPublisher "NetPlus"
#define AppId "{{7C2E5A4D-9A61-4D3B-9C2E-6B7A2D9E4F10}"

#ifndef PayloadDir
  #define PayloadDir "..\..\.data\installer-build\staging"
#endif
#ifndef OutputDir
  #define OutputDir "."
#endif
#ifndef BuildDefaultDir
  #define BuildDefaultDir "{autopf}\NetPlus"
#endif
#ifndef BuildCompression
  #define BuildCompression "lzma2/normal"
#endif
#ifndef BuildOutputBase
  #define BuildOutputBase "NetPlus-Beta-Setup-x64"
#endif

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion} (Internal Evaluation Beta, unsigned)
AppPublisher={#AppPublisher}
VersionInfoVersion=0.1.0.1
VersionInfoDescription=NetPlus Internal Evaluation Beta installer (UNSIGNED)
VersionInfoProductName={#AppName}
VersionInfoProductVersion=0.1.0.1
DefaultDirName={#BuildDefaultDir}
DefaultGroupName=NetPlus
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename={#BuildOutputBase}
SetupIconFile=assets\netplus.ico
UninstallDisplayIcon={app}\service\NetPlusAPI.exe
UninstallDisplayName={#AppName} {#AppVersion} (Internal Evaluation Beta)
Compression={#BuildCompression}
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
UsePreviousAppDir=yes
SetupLogging=yes
InfoBeforeFile=BETA_NOTICE.txt
; No code signing is configured. Do not add SignTool here.

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked

[InstallDelete]
Type: filesandordirs; Name: "{app}\server\web\dist"
Type: filesandordirs; Name: "{app}\server\api\dist"
Type: filesandordirs; Name: "{app}\server\api\migrations"

[Files]
Source: "{#PayloadDir}\server\api\*"; DestDir: "{app}\server\api"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\web\*"; DestDir: "{app}\server\web"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\runtime\*"; DestDir: "{app}\runtime"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\postgres\*"; DestDir: "{app}\postgres"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\caddy\*"; DestDir: "{app}\caddy"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\service\*"; DestDir: "{app}\service"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\redist\*"; DestDir: "{app}\redist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\notices\*"; DestDir: "{app}\notices"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\docs\*"; DestDir: "{app}\docs"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\host-agent\app\*"; DestDir: "{app}\host-agent"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\NetPlus Administration"; Filename: "{app}\NetPlus Portal.url"
Name: "{group}\NetPlus User Portal"; Filename: "{app}\NetPlus Portal.url"
Name: "{group}\NetPlus Service Manager"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\manage-server.ps1"""; WorkingDir: "{app}"
Name: "{group}\NetPlus Diagnostics"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\diagnostics.ps1"""; WorkingDir: "{app}"
Name: "{group}\Repair NetPlus"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\install-server.ps1"" -ConfigPath ""{commonappdata}\NetPlus\repair.json"" -Repair"; WorkingDir: "{app}"
Name: "{group}\NetPlus Host Agent (this Windows session)"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\start-host-agent.ps1"" -AllowHttp"; WorkingDir: "{app}"
Name: "{group}\Stop NetPlus Host Agent"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\start-host-agent.ps1"" -Stop"; WorkingDir: "{app}"
Name: "{group}\NetPlus Documentation"; Filename: "{app}\docs"
Name: "{group}\Uninstall NetPlus"; Filename: "{uninstallexe}"
Name: "{autodesktop}\NetPlus Portal"; Filename: "{app}\NetPlus Portal.url"; Tasks: desktopicon

[Run]
Filename: "{app}\NetPlus Portal.url"; Description: "Open the NetPlus portal"; Flags: shellexec nowait postinstall skipifsilent; Check: InstallSucceeded
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\install-server.ps1"" -ConfigPath ""{tmp}\netplus-install.json"""; StatusMsg: "Installing NetPlus: PostgreSQL, migrations, administrator and Windows services..."; Flags: runhidden waituntilterminated; Check: NotRepair
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\install-server.ps1"" -ConfigPath ""{commonappdata}\NetPlus\repair.json"" -Repair"; StatusMsg: "Repairing NetPlus services and configuration..."; Flags: runhidden waituntilterminated; Check: IsRepair

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\start-host-agent.ps1"" -Stop"; Flags: runhidden waituntilterminated; RunOnceId: "NetPlusBetaHostAgent"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\uninstall-server.ps1"" -InstallDir ""{app}"""; Flags: runhidden waituntilterminated; RunOnceId: "NetPlusBetaServices"

[UninstallDelete]
Type: files; Name: "{app}\server\api\.env"
Type: files; Name: "{app}\service\NetPlusAPI.xml"
Type: files; Name: "{app}\service\NetPlusTLS.xml"
Type: files; Name: "{app}\NetPlus Portal.url"
Type: files; Name: "{app}\install-manifest.json"
Type: files; Name: "{app}\install-result.json"
Type: files; Name: "{app}\remove-data.flag"

[Code]
var
  NetworkPage: TInputQueryWizardPage;
  LanPage: TInputOptionWizardPage;
  AdminPage: TInputQueryWizardPage;
  DatabasePage: TInputQueryWizardPage;
  TlsPage: TInputQueryWizardPage;
  OptionsPage: TInputOptionWizardPage;

  PublicHost, LanMode, HttpPort, DatabasePort: String;
  AdminEmail, AdminPassword, AdminPasswordConfirm: String;
  TlsPort, CertFile, KeyFile: String;
  UseHttps, LanHttp, BindAll, TrustLocalCa, StartService, AllowFirewall: Boolean;
  SilentIni: String;

function JsonEscape(S: String): String;
begin
  Result := S;
  StringChangeEx(Result, '\', '\\', True);
  StringChangeEx(Result, '"', '"', True);
  StringChangeEx(Result, #13#10, '\n', True);
  StringChangeEx(Result, #10, '\n', True);
  StringChangeEx(Result, #13, '\n', True);
end;

function JsonBool(Value: Boolean): String;
begin
  if Value then Result := 'true' else Result := 'false';
end;

function ValidPort(S: String): Boolean;
var
  N: Integer;
begin
  N := StrToIntDef(S, 0);
  Result := (N >= 1) and (N <= 65535) and (IntToStr(N) = Trim(S));
end;

function ValidEmail(S: String): Boolean;
var
  AtPos, DotPos: Integer;
begin
  S := Trim(S);
  AtPos := Pos('@', S);
  DotPos := Pos('.', S);
  Result := (AtPos > 1) and (DotPos > AtPos + 1) and (Pos(' ', S) = 0);
end;

function IsRepair: Boolean;
begin
  Result := ExpandConstant('{param:REPAIR|0}') = '1';
end;

function NotRepair: Boolean;
begin
  Result := not IsRepair;
end;

procedure StopNetPlusForUpgrade;
var
  ResultCode: Integer;
  AgentScript: String;
begin
  AgentScript := ExpandConstant('{app}\scripts\start-host-agent.ps1');
  if FileExists(AgentScript) then
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -ExecutionPolicy Bypass -File "' + AgentScript + '" -Stop', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -Command "$names=@(''NetPlusTLS'',''NetPlusAPI'',''NetPlusPostgres''); foreach($n in $names){$s=Get-Service $n -ErrorAction SilentlyContinue; if($s){Stop-Service $n -Force -ErrorAction SilentlyContinue}}; Get-CimInstance Win32_Process | Where-Object { $_.Name -eq ''node.exe'' -and $_.CommandLine -like ''*NetPlus*host-agent*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Get-Process NetPlusWgcCapture -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 3"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function InstallSucceeded: Boolean;
var
  TextAnsi: AnsiString;
  Text: String;
  ResultPath: String;
begin
  Result := False;
  ResultPath := ExpandConstant('{app}\install-result.json');
  if not FileExists(ResultPath) then Exit;
  if not LoadStringFromFile(ResultPath, TextAnsi) then Exit;
  Text := String(TextAnsi);
  Result := (Pos('"status"', Text) > 0) and (Pos('"ok"', Text) > 0);
end;

function GetCustomSetupExitCode: Integer;
begin
  if InstallSucceeded then Result := 0 else Result := 1;
end;

procedure InitializeWizard;
begin
  PublicHost := '';
  HttpPort := '8080';
  DatabasePort := '55432';
  TlsPort := '8443';
  UseHttps := False;
  LanHttp := False;
  BindAll := False;
  TrustLocalCa := True;
  StartService := True;
  AllowFirewall := False;
  AdminEmail := '';
  AdminPassword := '';
  AdminPasswordConfirm := '';

  SilentIni := Trim(ExpandConstant('{param:SILENTINI|}'));
  if SilentIni <> '' then begin
    AdminEmail := GetIniString('admin', 'email', '', SilentIni);
    AdminPassword := GetIniString('admin', 'password', '', SilentIni);
    HttpPort := GetIniString('network', 'httpPort', HttpPort, SilentIni);
    DatabasePort := GetIniString('network', 'databasePort', DatabasePort, SilentIni);
    PublicHost := GetIniString('network', 'publicHost', '', SilentIni);
    TlsPort := GetIniString('network', 'tlsPort', TlsPort, SilentIni);
    CertFile := GetIniString('network', 'certFile', '', SilentIni);
    KeyFile := GetIniString('network', 'keyFile', '', SilentIni);
    LanMode := LowerCase(GetIniString('network', 'mode', '', SilentIni));
    LanHttp := (LanMode = 'lan-http') or (GetIniString('network', 'lanHttp', '0', SilentIni) = '1');
    UseHttps := (not LanHttp) and ((LanMode = 'lan-https') or (LanMode = 'https') or (LanMode = 'lan') or (GetIniString('network', 'lan', '0', SilentIni) = '1'));
    BindAll := UseHttps or LanHttp;
    AllowFirewall := UseHttps or LanHttp;
    if (not UseHttps) and (not LanHttp) and (Trim(PublicHost) = '') then PublicHost := 'localhost';
    TrustLocalCa := GetIniString('options', 'trustLocalCa', '1', SilentIni) <> '0';
    StartService := GetIniString('options', 'startService', '1', SilentIni) <> '0';
  end;

  LanPage := CreateInputOptionPage(wpSelectDir,
    'Evaluation mode',
    'Where will the portal be reachable?',
    'Loopback HTTP is the simplest trusted-machine evaluation mode. Private LAN HTTPS uses the bundled Caddy proxy. Private LAN HTTP is an explicit insecure lab mode that works with the server IP but must never be exposed to the public internet.',
    True, False);
  LanPage.Add('This computer only (HTTP on 127.0.0.1, recommended for evaluation)');
  LanPage.Add('Private LAN (HTTPS through Caddy; requires a trusted certificate/CA)');
  LanPage.Add('Private LAN HTTP (insecure; trusted lab only, no certificate)');
  if LanHttp then LanPage.Values[2] := True else if UseHttps then LanPage.Values[1] := True else LanPage.Values[0] := True;

  NetworkPage := CreateInputQueryPage(LanPage.ID,
    'Network',
    'Local port and hostname',
    'Loopback mode binds only 127.0.0.1. LAN HTTPS publishes through Caddy on the TLS port. LAN HTTP binds the API directly to all interfaces on the HTTP port. Do not include http:// or https:// in the hostname.');
  NetworkPage.Add('HTTP/API port:', False);
  NetworkPage.Add('Public hostname:', False);
  NetworkPage.Values[0] := HttpPort;
  NetworkPage.Values[1] := PublicHost;

  AdminPage := CreateInputQueryPage(NetworkPage.ID,
    'Initial administrator',
    'First NetPlus administrator',
    'This account is created only when the database has no users. The password is used once to seed the account; it is not written to the installed configuration or the installation log. Changing it later is optional.');
  AdminPage.Add('Email address:', False);
  AdminPage.Add('Password (at least 12 characters):', True);
  AdminPage.Add('Confirm password:', True);
  AdminPage.Values[0] := AdminEmail;

  DatabasePage := CreateInputQueryPage(AdminPage.ID,
    'Embedded PostgreSQL',
    'Self-contained database instance',
    'NetPlus installs its own PostgreSQL 16 cluster under C:\ProgramData\NetPlus\database. It binds to 127.0.0.1 only and uses a random password. Choose a free port if 55432 is already in use. Existing data is preserved on upgrade; this page never connects to an unrelated PostgreSQL server.');
  DatabasePage.Add('PostgreSQL port:', False);
  DatabasePage.Values[0] := DatabasePort;

  TlsPage := CreateInputQueryPage(DatabasePage.ID,
    'Private LAN HTTPS',
    'Caddy TLS settings',
    'Leave the certificate fields empty to use the Caddy internal CA. Install that CA only on evaluation clients you control. Provide both PEM files to use an existing certificate.');
  TlsPage.Add('HTTPS port:', False);
  TlsPage.Add('Certificate PEM path (optional):', False);
  TlsPage.Add('Private key PEM path (optional):', False);
  TlsPage.Values[0] := TlsPort;

  OptionsPage := CreateInputOptionPage(TlsPage.ID,
    'Installation options',
    'Services and trust',
    'Services start automatically unless cleared. The host agent runs interactively after an administrator enrolls it, not as a Session 0 service.',
    True, False);
  OptionsPage.Add('Start NetPlus services now (automatic on boot)');
  OptionsPage.Add('Trust the Caddy local CA in this Windows machine store (LAN mode only)');
  OptionsPage.Values[0] := StartService;
  OptionsPage.Values[1] := TrustLocalCa;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = TlsPage.ID then Result := not UseHttps;
  if PageID = AdminPage.ID then Result := IsRepair;
  if PageID = DatabasePage.ID then Result := IsRepair;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if WizardSilent then Exit;
  if CurPageID = LanPage.ID then begin
    UseHttps := LanPage.Values[1];
    LanHttp := LanPage.Values[2];
    BindAll := UseHttps or LanHttp;
    AllowFirewall := UseHttps or LanHttp;
    if (UseHttps or LanHttp) and (Trim(NetworkPage.Values[1]) = '') then
      NetworkPage.Values[1] := ExpandConstant('{computername}');
  end else if CurPageID = NetworkPage.ID then begin
    PublicHost := Trim(NetworkPage.Values[1]);
    HttpPort := Trim(NetworkPage.Values[0]);
    if not ValidPort(HttpPort) then begin
      MsgBox('Enter a valid API port between 1 and 65535.', mbError, MB_OK);
      Result := False;
    end else if (not ValidEmail('x@y.z')) then begin
      Result := False;
    end;
    if (not UseHttps) and (not LanHttp) and ((PublicHost = '') or (LowerCase(PublicHost) = 'localhost') or (PublicHost = '127.0.0.1')) then
      PublicHost := 'localhost';
    if (UseHttps or LanHttp) and (PublicHost = '') then begin
      MsgBox('Enter the DNS name or IP address evaluation clients will use.', mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = AdminPage.ID then begin
    AdminEmail := Trim(AdminPage.Values[0]);
    AdminPassword := AdminPage.Values[1];
    AdminPasswordConfirm := AdminPage.Values[2];
    if not ValidEmail(AdminEmail) then begin
      MsgBox('Enter a valid administrator email address.', mbError, MB_OK);
      Result := False;
    end else if Length(AdminPassword) < 12 then begin
      MsgBox('The administrator password must be at least 12 characters.', mbError, MB_OK);
      Result := False;
    end else if AdminPassword <> AdminPasswordConfirm then begin
      MsgBox('The administrator passwords do not match.', mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = DatabasePage.ID then begin
    DatabasePort := Trim(DatabasePage.Values[0]);
    if not ValidPort(DatabasePort) then begin
      MsgBox('Enter a valid PostgreSQL port between 1 and 65535.', mbError, MB_OK);
      Result := False;
    end else if (not UseHttps) and (DatabasePort = HttpPort) then begin
      MsgBox('The PostgreSQL port must differ from the portal/API port.', mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = TlsPage.ID then begin
    TlsPort := Trim(TlsPage.Values[0]);
    CertFile := Trim(TlsPage.Values[1]);
    KeyFile := Trim(TlsPage.Values[2]);
    if not ValidPort(TlsPort) then begin
      MsgBox('Enter a valid HTTPS port between 1 and 65535.', mbError, MB_OK);
      Result := False;
    end else if ((CertFile = '') <> (KeyFile = '')) then begin
      MsgBox('Provide both the certificate and private key, or leave both empty for the Caddy internal CA.', mbError, MB_OK);
      Result := False;
    end else if (CertFile <> '') and (not FileExists(CertFile)) then begin
      MsgBox('The certificate file does not exist: ' + CertFile, mbError, MB_OK);
      Result := False;
    end else if (KeyFile <> '') and (not FileExists(KeyFile)) then begin
      MsgBox('The private key file does not exist: ' + KeyFile, mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = OptionsPage.ID then begin
    StartService := OptionsPage.Values[0];
    TrustLocalCa := OptionsPage.Values[1];
    if UseHttps and (not TrustLocalCa) then
      MsgBox('The Caddy local CA will not be trusted on this machine. Browsers will show a certificate warning until you install the CA manually. Do not disable certificate checks.', mbInformation, MB_OK);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Json, ConfigPath: String;
begin
  Result := '';
  if WizardSilent and (SilentIni = '') then begin
    Result := 'Silent installation requires /SILENTINI=<path> containing [admin] email and password.';
    Exit;
  end;
  if (not IsRepair) and (Length(AdminPassword) < 12) then begin
    Result := 'A password of at least 12 characters for the initial administrator is required.';
    Exit;
  end;
  if (not UseHttps) and (not LanHttp) and (Trim(PublicHost) = '') then PublicHost := 'localhost';
  if not ValidPort(HttpPort) then begin
    Result := 'Enter a valid API port between 1 and 65535.';
    Exit;
  end;
  if UseHttps and (not ValidPort(TlsPort)) then begin
    Result := 'Enter a valid HTTPS port between 1 and 65535.';
    Exit;
  end;
  if (UseHttps or LanHttp) and (Trim(PublicHost) = '') then begin
    Result := 'A public hostname or IP address is required for LAN mode.';
    Exit;
  end;
  DeleteFile(ExpandConstant('{app}\install-result.json'));
  if IsRepair and (not FileExists(ExpandConstant('{commonappdata}\NetPlus\repair.json'))) then begin
    Result := 'Repair requires the installed Repair NetPlus shortcut or a previous successful install. Reinstall NetPlus instead.';
    Exit;
  end;

  StopNetPlusForUpgrade;

  Json := '{' + #13#10;
  Json := Json + '  "installDir": "' + JsonEscape(ExpandConstant('{app}')) + '",' + #13#10;
  Json := Json + '  "dataDir": "' + JsonEscape(ExpandConstant('{commonappdata}\NetPlus')) + '",' + #13#10;
  Json := Json + '  "publicHost": "' + JsonEscape(PublicHost) + '",' + #13#10;
  Json := Json + '  "httpPort": ' + HttpPort + ',' + #13#10;
  Json := Json + '  "bindAll": ' + JsonBool(BindAll) + ',' + #13#10;
  Json := Json + '  "allowFirewall": ' + JsonBool(AllowFirewall) + ',' + #13#10;
  Json := Json + '  "embeddedDatabase": true,' + #13#10;
  Json := Json + '  "databasePort": ' + DatabasePort + ',' + #13#10;
  Json := Json + '  "createDatabase": ' + JsonBool(not IsRepair) + ',' + #13#10;
  Json := Json + '  "runSeed": ' + JsonBool(not IsRepair) + ',' + #13#10;
  Json := Json + '  "adminEmail": "' + JsonEscape(AdminEmail) + '",' + #13#10;
  Json := Json + '  "adminPassword": "' + JsonEscape(AdminPassword) + '",' + #13#10;
  Json := Json + '  "useHttps": ' + JsonBool(UseHttps) + ',' + #13#10;
  Json := Json + '  "lanHttp": ' + JsonBool(LanHttp) + ',' + #13#10;
  Json := Json + '  "tlsPort": ' + TlsPort + ',' + #13#10;
  Json := Json + '  "certFile": "' + JsonEscape(CertFile) + '",' + #13#10;
  Json := Json + '  "keyFile": "' + JsonEscape(KeyFile) + '",' + #13#10;
  Json := Json + '  "trustLocalCa": ' + JsonBool(TrustLocalCa) + ',' + #13#10;
  Json := Json + '  "startService": ' + JsonBool(StartService) + ',' + #13#10;
  Json := Json + '  "buildOnly": true' + #13#10;
  Json := Json + '}' + #13#10;

  ConfigPath := ExpandConstant('{tmp}\netplus-install.json');
  if not SaveStringToFile(ConfigPath, Json, False) then
    Result := 'Could not write the installer configuration to ' + ConfigPath;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultPath, Text: String;
  TextAnsi: AnsiString;
begin
  if CurStep = ssDone then begin
    ResultPath := ExpandConstant('{app}\install-result.json');
    if FileExists(ResultPath) and LoadStringFromFile(ResultPath, TextAnsi) then begin
      Text := String(TextAnsi);
      if (Pos('"status"', Text) > 0) and (Pos('"failed"', Text) > 0) then
        MsgBox('NetPlus files were copied, but the configured services or database did not become healthy.' + #13#10 + #13#10 +
               'Open Start Menu > NetPlus > NetPlus Diagnostics, inspect C:\ProgramData\NetPlus\logs, then repair or reinstall.' + #13#10 + #13#10 +
               'The installation is NOT considered successful.', mbError, MB_OK);
    end;
  end;
end;

procedure DeinitializeSetup;
var
  ConfigPath: String;
begin
  ConfigPath := ExpandConstant('{tmp}\netplus-install.json');
  if FileExists(ConfigPath) then DeleteFile(ConfigPath);
end;

function InitializeUninstall: Boolean;
var
  FlagPath: String;
begin
  Result := True;
  if ExpandConstant('{param:REMOVEDATA|0}') = '1' then begin
    FlagPath := ExpandConstant('{app}\remove-data.flag');
    SaveStringToFile(FlagPath, '1', False);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  FlagPath: String;
begin
  if CurUninstallStep = usUninstall then begin
    if not UninstallSilent then begin
      if MsgBox('Delete the NetPlus database and all user data under C:\ProgramData\NetPlus?' + #13#10 + #13#10 +
                'Choose No to keep the database, keys, recordings and logs for a future upgrade.' + #13#10 +
                'This action cannot be undone.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then begin
        FlagPath := ExpandConstant('{app}\remove-data.flag');
        SaveStringToFile(FlagPath, '1', False);
      end else begin
        // A previous /REMOVEDATA=1 parameter must not survive an explicit No.
        FlagPath := ExpandConstant('{app}\remove-data.flag');
        DeleteFile(FlagPath);
      end;
    end;
  end;
end;
