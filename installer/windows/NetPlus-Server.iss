; NetPlus Server installer (Inno Setup 7).
; BUILD ONLY: unsigned and not tested on a clean machine.
; Build with installer/windows/build-installers.ps1.

#define AppName "NetPlus Server"
#define AppVersion "0.1.0"
#define AppPublisher "NetPlus"
#define AppId "{{B3E3C2B0-6E5B-4C67-9A4E-0E4C9A6F2D11}"

#ifndef PayloadDir
  #define PayloadDir "..\..\.data\installer-build\staging"
#endif
#ifndef OutputDir
  #define OutputDir "."
#endif
#ifndef BuildPrivileges
  #define BuildPrivileges "admin"
#endif
#ifndef BuildDefaultDir
  #define BuildDefaultDir "{autopf}\NetPlus Server"
#endif
#ifndef BuildCompression
  #define BuildCompression "lzma2/max"
#endif
#ifndef BuildOutputBase
  #define BuildOutputBase "NetPlus-Server-Setup-x64"
#endif

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion} (pre-release, unsigned)
AppPublisher={#AppPublisher}
VersionInfoVersion=0.1.0.0
VersionInfoDescription=NetPlus Server installer (BUILD ONLY, unsigned)
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}
DefaultDirName={#BuildDefaultDir}
DefaultGroupName=NetPlus
DisableProgramGroupPage=yes
PrivilegesRequired={#BuildPrivileges}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename={#BuildOutputBase}
SetupIconFile=assets\netplus.ico
UninstallDisplayIcon={app}\service\NetPlusAPI.exe
UninstallDisplayName={#AppName} {#AppVersion} (BUILD ONLY, unsigned)
Compression={#BuildCompression}
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
UsePreviousAppDir=yes
SetupLogging=yes
InfoBeforeFile=BUILD_ONLY.txt
; No code signing is configured. Do not add SignTool here.

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked
Name: "startservice"; Description: "Start the NetPlus services after installation"; GroupDescription: "Services:"; Flags: checkedonce
Name: "firewall"; Description: "Add a Windows Firewall rule for the selected port (private/domain networks only)"; GroupDescription: "Network:"; Flags: unchecked


[Files]
Source: "{#PayloadDir}\server\api\*"; DestDir: "{app}\server\api"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\web\*"; DestDir: "{app}\server\web"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\runtime\*"; DestDir: "{app}\runtime"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\caddy\*"; DestDir: "{app}\caddy"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\service\*"; DestDir: "{app}\service"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\server\notices\*"; DestDir: "{app}\notices"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\host-agent\app\*"; DestDir: "{app}\host-agent"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#PayloadDir}\host-agent\service\NetPlusHostAgent.exe"; DestDir: "{app}\service"; Flags: ignoreversion

[Icons]
Name: "{group}\NetPlus Portal"; Filename: "{app}\NetPlus Portal.url"; WorkingDir: "{app}"
Name: "{group}\NetPlus Server Console"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\manage-server.ps1"""; WorkingDir: "{app}"
Name: "{group}\Repair NetPlus Server"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\repair-server.ps1"""; WorkingDir: "{app}"
Name: "{group}\Configure NetPlus Host Agent"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\configure-host-agent.ps1"""; WorkingDir: "{app}"
Name: "{group}\Uninstall NetPlus Server"; Filename: "{uninstallexe}"
Name: "{autodesktop}\NetPlus Portal"; Filename: "{app}\NetPlus Portal.url"; WorkingDir: "{app}"; Tasks: desktopicon

#ifndef SkipPostInstall
[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\install-server.ps1"" -ConfigPath ""{tmp}\netplus-install.json"""; StatusMsg: "Configuring NetPlus Server, PostgreSQL and Windows services..."; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\uninstall-server.ps1"" -InstallDir ""{app}"""; Flags: runhidden waituntilterminated; RunOnceId: "NetPlusServerServices"
#endif

[UninstallDelete]
Type: files; Name: "{app}\NetPlus Portal.url"
Type: files; Name: "{app}\install-manifest.json"
Type: files; Name: "{app}\install-result.json"

[Code]
var
  BindPage: TInputOptionWizardPage;
  NetworkPage: TInputQueryWizardPage;
  DatabasePage: TInputQueryWizardPage;
  DatabaseOptionsPage: TInputOptionWizardPage;
  AdminPage: TInputQueryWizardPage;
  TlsModePage: TInputOptionWizardPage;
  TlsPage: TInputQueryWizardPage;
  OptionsPage: TInputOptionWizardPage;

  PublicHost, HttpPort, DatabaseUrl, AdminEmail, AdminPassword, AdminPasswordConfirm: String;
  TlsPort, CertFile, KeyFile: String;
  BindAll, CreateDatabase, RunSeed, UseHttps, TrustLocalCa, AllowFirewall, StartService: Boolean;

function JsonEscape(S: String): String;
begin
  Result := S;
  StringChangeEx(Result, '\', '\\', True);
  StringChangeEx(Result, '"', '\"', True);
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

function ValidHost(S: String): Boolean;
begin
  S := Trim(S);
  Result := (S <> '') and (Pos('://', S) = 0) and (Pos('/', S) = 0) and (Pos(' ', S) = 0) and (Pos('\', S) = 0);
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

procedure InitializeWizard;
begin
  PublicHost := 'localhost';
  HttpPort := '8080';
  DatabaseUrl := 'postgres://postgres@localhost:5432/netplus';
  TlsPort := '443';
  BindAll := False;
  CreateDatabase := True;
  RunSeed := True;
  UseHttps := True;
  TrustLocalCa := False;
  AllowFirewall := False;
  StartService := True;

  BindPage := CreateInputOptionPage(wpSelectDir,
    'Network binding',
    'Choose where the NetPlus portal listens.',
    'Loopback is safest when a reverse proxy already exists. All interfaces exposes the selected port to the network; add a firewall rule below if needed.',
    True, False);
  BindPage.Add('Loopback only (127.0.0.1)');
  BindPage.Add('All interfaces (0.0.0.0)');
  BindPage.Values[0] := True;

  NetworkPage := CreateInputQueryPage(BindPage.ID,
    'Network',
    'Public hostname and HTTP port',
    'Enter the DNS name or IP address users will use. Do not include http:// or https://. The API itself always listens on the loopback interface when HTTPS is used.');
  NetworkPage.Add('Public hostname:', False);
  NetworkPage.Add('HTTP port:', False);
  NetworkPage.Values[0] := PublicHost;
  NetworkPage.Values[1] := HttpPort;

  DatabasePage := CreateInputQueryPage(NetworkPage.ID,
    'PostgreSQL connection',
    'Existing PostgreSQL server',
    'NetPlus requires PostgreSQL 14 or newer. Enter a postgres:// URL. URL-encode special characters in the password. The URL is stored in server\api\.env with an ACL restricted to SYSTEM and Administrators.');
  DatabasePage.Add('Database URL:', False);
  DatabasePage.Values[0] := DatabaseUrl;

  DatabaseOptionsPage := CreateInputOptionPage(DatabasePage.ID,
    'Database bootstrap',
    'Schema and first administrator',
    'The installer can create the database (requires CREATEDB), apply migrations and create the first administrator. Uncheck seeding only when upgrading an existing installation.',
    False, False);
  DatabaseOptionsPage.Add('Create the database if it does not exist');
  DatabaseOptionsPage.Add('Apply migrations and create the initial administrator');
  DatabaseOptionsPage.Values[0] := True;
  DatabaseOptionsPage.Values[1] := True;

  AdminPage := CreateInputQueryPage(DatabaseOptionsPage.ID,
    'Initial administrator',
    'First NetPlus administrator',
    'This account is created only if the organization has no users. The password is not written to disk after seeding; the account must change it at first login.');
  AdminPage.Add('Email address:', False);
  AdminPage.Add('Password (at least 12 characters):', True);
  AdminPage.Add('Confirm password:', True);

  TlsModePage := CreateInputOptionPage(AdminPage.ID,
    'TLS / HTTP mode',
    'How should browsers reach NetPlus?',
    'HTTPS uses the bundled Caddy reverse proxy. The self-signed internal CA is encrypted but not trusted by browsers until its root is installed. HTTP mode is insecure and is intended only for isolated evaluation.',
    True, False);
  TlsModePage.Add('HTTPS with bundled Caddy (recommended)');
  TlsModePage.Add('HTTP only (insecure, evaluation only)');
  TlsModePage.Values[0] := True;

  TlsPage := CreateInputQueryPage(TlsModePage.ID,
    'TLS settings',
    'HTTPS port and certificate',
    'Leave both certificate fields empty to use Caddy internal CA (self-signed). Provide both PEM files to use an existing certificate. The public hostname above must match the certificate.');
  TlsPage.Add('HTTPS port:', False);
  TlsPage.Add('Certificate PEM path (optional):', False);
  TlsPage.Add('Private key PEM path (optional):', False);
  TlsPage.Values[0] := TlsPort;

  OptionsPage := CreateInputOptionPage(TlsPage.ID,
    'Options',
    'Service and network options',
    'These choices are applied after files are copied. Firewall changes require explicit selection and affect Domain and Private profiles only.',
    False, False);
  OptionsPage.Add('Start NetPlus services after installation');
  OptionsPage.Add('Add a Windows Firewall rule for the selected port');
  OptionsPage.Add('Trust the Caddy local CA in the Windows certificate store (internal CA only)');
  OptionsPage.Values[0] := True;
  OptionsPage.Values[1] := False;
  OptionsPage.Values[2] := False;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = AdminPage.ID then Result := not RunSeed;
  if PageID = TlsPage.ID then Result := not UseHttps;
  if PageID = OptionsPage.ID then Result := False;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  // Silent/test installs do not walk the wizard. The production installer is
  // interactive; this keeps /VERYSILENT usable for build verification.
  if WizardSilent then Exit;
  if CurPageID = BindPage.ID then begin
    BindAll := BindPage.Values[1];
    if BindAll and (Trim(NetworkPage.Values[0]) = '') then NetworkPage.Values[0] := ExpandConstant('{computername}');
  end else if CurPageID = NetworkPage.ID then begin
    PublicHost := Trim(NetworkPage.Values[0]);
    HttpPort := Trim(NetworkPage.Values[1]);
    if not ValidHost(PublicHost) then begin
      MsgBox('Enter a hostname or IP address without a scheme, slash or spaces.', mbError, MB_OK);
      Result := False;
    end else if not ValidPort(HttpPort) then begin
      MsgBox('Enter an HTTP port between 1 and 65535.', mbError, MB_OK);
      Result := False;
    end else if (not BindAll) and (PublicHost <> 'localhost') and (PublicHost <> '127.0.0.1') then begin
      if MsgBox('Loopback binding was selected but the public hostname is not localhost. Remote browsers will not reach this server. Continue?', mbConfirmation, MB_YESNO) <> IDYES then Result := False;
    end;
  end else if CurPageID = DatabasePage.ID then begin
    DatabaseUrl := Trim(DatabasePage.Values[0]);
    if (Copy(DatabaseUrl, 1, 11) <> 'postgres://') and (Copy(DatabaseUrl, 1, 13) <> 'postgresql://') then begin
      MsgBox('The database URL must start with postgres:// or postgresql://.', mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = DatabaseOptionsPage.ID then begin
    CreateDatabase := DatabaseOptionsPage.Values[0];
    RunSeed := DatabaseOptionsPage.Values[1];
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
  end else if CurPageID = TlsModePage.ID then begin
    UseHttps := TlsModePage.Values[0];
  end else if CurPageID = TlsPage.ID then begin
    TlsPort := Trim(TlsPage.Values[0]);
    CertFile := Trim(TlsPage.Values[1]);
    KeyFile := Trim(TlsPage.Values[2]);
    if not ValidPort(TlsPort) then begin
      MsgBox('Enter an HTTPS port between 1 and 65535.', mbError, MB_OK);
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
    AllowFirewall := OptionsPage.Values[1];
    TrustLocalCa := OptionsPage.Values[2];
    if AllowFirewall and (not BindAll) then begin
      MsgBox('A firewall rule is only useful when binding all interfaces. The rule will be skipped because loopback was selected.', mbInformation, MB_OK);
    end;
    if AllowFirewall and BindAll then begin
      if MsgBox('This will add an inbound TCP rule for the selected port on Domain and Private profiles. Continue?', mbConfirmation, MB_YESNO) <> IDYES then Result := False;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Json, ConfigPath: String;
begin
  Result := '';
  if WizardIsTaskSelected('startservice') then StartService := True;
  if WizardIsTaskSelected('firewall') then AllowFirewall := True;
  if not RunSeed then begin
    AdminEmail := '';
    AdminPassword := '';
  end;

  Json := '{' + #13#10;
  Json := Json + '  "installDir": "' + JsonEscape(ExpandConstant('{app}')) + '",' + #13#10;
  Json := Json + '  "dataDir": "' + JsonEscape(ExpandConstant('{commonappdata}\NetPlus')) + '",' + #13#10;
  Json := Json + '  "publicHost": "' + JsonEscape(PublicHost) + '",' + #13#10;
  Json := Json + '  "httpPort": ' + HttpPort + ',' + #13#10;
  Json := Json + '  "bindAll": ' + JsonBool(BindAll) + ',' + #13#10;
  Json := Json + '  "allowFirewall": ' + JsonBool(AllowFirewall) + ',' + #13#10;
  Json := Json + '  "databaseUrl": "' + JsonEscape(DatabaseUrl) + '",' + #13#10;
  Json := Json + '  "createDatabase": ' + JsonBool(CreateDatabase) + ',' + #13#10;
  Json := Json + '  "runSeed": ' + JsonBool(RunSeed) + ',' + #13#10;
  Json := Json + '  "adminEmail": "' + JsonEscape(AdminEmail) + '",' + #13#10;
  Json := Json + '  "adminPassword": "' + JsonEscape(AdminPassword) + '",' + #13#10;
  Json := Json + '  "useHttps": ' + JsonBool(UseHttps) + ',' + #13#10;
  Json := Json + '  "tlsPort": ' + TlsPort + ',' + #13#10;
  Json := Json + '  "certFile": "' + JsonEscape(CertFile) + '",' + #13#10;
  Json := Json + '  "keyFile": "' + JsonEscape(KeyFile) + '",' + #13#10;
  Json := Json + '  "trustLocalCa": ' + JsonBool(TrustLocalCa) + ',' + #13#10;
  Json := Json + '  "startService": ' + JsonBool(StartService) + ',' + #13#10;
  Json := Json + '  "buildOnly": true' + #13#10;
  Json := Json + '}' + #13#10;

  ConfigPath := ExpandConstant('{tmp}\netplus-install.json');
  if not SaveStringToFile(ConfigPath, Json, False) then begin
    Result := 'Could not write the installer configuration to ' + ConfigPath;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultPath: String;
  TextAnsi: AnsiString;
  Text: String;
begin
  if CurStep = ssDone then begin
    ResultPath := ExpandConstant('{app}\install-result.json');
    if FileExists(ResultPath) then begin
      if LoadStringFromFile(ResultPath, TextAnsi) then begin
        Text := String(TextAnsi);
        if (Pos('"status"', Text) > 0) and (Pos('"failed"', Text) > 0) then begin
          MsgBox('NetPlus files were copied, but post-install configuration failed.' + #13#10 + #13#10 +
                 'Open the NetPlus Server Console or inspect the log under C:\ProgramData\NetPlus\logs, then run Repair NetPlus Server.' + #13#10 + #13#10 +
                 'The installed services may not be running.', mbError, MB_OK);
        end;
      end;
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

