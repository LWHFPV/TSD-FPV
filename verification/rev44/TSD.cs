using System;
using System.Text;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;
using System.Drawing;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using System.Runtime.InteropServices;
class TSD {
 const string origin="https://lwhfpv.github.io", run=@"Software\Microsoft\Windows\CurrentVersion\Run", id="TSDControllerReader";
 static string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),id), exe=Path.Combine(dir,"TSD.exe");
 static TcpListener listener;
 static JavaScriptSerializer json=new JavaScriptSerializer();
 static string Hash(string name){using(var h=SHA256.Create())return "mtp:"+BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(name))).Replace("-","").Substring(0,16).ToLowerInvariant();}
 static dynamic Child(dynamic folder,string name){
  foreach(dynamic item in folder.Items())if(item.IsFolder&&String.Equals((string)item.Name,name,StringComparison.OrdinalIgnoreCase))return item.GetFolder;
  return null;
 }
  static byte[] ReadSlot(dynamic shell,dynamic f,string name){
  string tmp=Path.Combine(dir,Guid.NewGuid().ToString("N")); Directory.CreateDirectory(tmp);
  try{
   long size=Convert.ToInt64(f.Size);
   if(size<22||size>4194304)throw new Exception("파일 크기 확인 필요 (최대 4MB)");
   shell.NameSpace(tmp).CopyHere(f,20);
   string file=Path.Combine(tmp,name);
   for(int n=0;n<120;n++){
    Thread.Sleep(150);
    try{if(File.Exists(file)&&new FileInfo(file).Length==size){
     using(var s=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.None))
     using(var b=new BinaryReader(s)){byte[] a=b.ReadBytes((int)size);if(a.Length==size&&a[0]==80&&a[1]==75)return a;}
    }}catch(IOException){}
   }
   throw new Exception("KMZ 읽기 시간 초과");
  }finally{try{Directory.Delete(tmp,true);}catch{}}
 }
 static string Digest(byte[] a){using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(a)).Replace("-","");}
 static object Exchange(dynamic shell,dynamic sub,dynamic f,string name,string target,byte[] input,string expected){
  if(name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||name!=Path.GetFileName(name))throw new Exception("파일명 오류");
  byte[] original=ReadSlot(shell,f,name);
  if(input==null)return new{ok=true,kmz=Convert.ToBase64String(original),hash=Digest(original)};
  if(expected!=Digest(original))throw new Exception("저장 대상이 변경되었습니다. 다시 확인하세요.");
  if(input.Length<22||input.Length>4194304||input[0]!=80||input[1]!=75||input[2]!=3||input[3]!=4)throw new Exception("KMZ 형식 오류");
  if(MessageBox.Show("DJI Fly 임무 파일을 교체할까요?\n"+target+"\n원본을 PC에 백업합니다. DJI Fly 인식 및 비행 미검증.","TSD 임무 저장",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)throw new Exception("저장 취소");
  string backup=Path.Combine(dir,"Backups",DateTime.Now.ToString("yyyyMMdd_HHmmss")+"_"+Guid.NewGuid().ToString("N").Substring(0,8));
  Directory.CreateDirectory(backup);string dest=Path.Combine(backup,name);
  File.WriteAllBytes(dest,original);if(Digest(File.ReadAllBytes(dest))!=expected)throw new Exception("백업 실패");
  File.WriteAllText(Path.Combine(backup,"target.txt"),target);
  string outdir=Path.Combine(backup,"edited");Directory.CreateDirectory(outdir);
  string file=Path.Combine(outdir,name);File.WriteAllBytes(file,input);
  try{
   if(Digest(ReadSlot(shell,f,name))!=expected)throw new Exception("원본 변경");
   sub.GetFolder.CopyHere(file,0);
   for(int n=0;n<12;n++){
    Thread.Sleep(800);
    foreach(dynamic x in sub.GetFolder.Items()){
     if(x.IsFolder||!String.Equals((string)x.Name,(string)f.Name,StringComparison.OrdinalIgnoreCase)||Convert.ToInt64(x.Size)!=input.Length)continue;
     byte[] check=ReadSlot(shell,x,name);
     if(Digest(check)==Digest(input))return new{ok=true,verified=true,backup=dest,hash=Digest(check)};
    }
   }
   throw new Exception("재조회 불일치 또는 복사 취소");
  }catch(Exception e){throw new Exception(e.Message+" · 저장 미확인 · 원본 백업 "+dest);}
 }

 // New registration is intentionally isolated from the existing v2 replace API.
 const int RegistrationLimit=100, RegistrationBodyLimit=33554432;
 public class RegistrationFile { public string label {get;set;} public string kmz {get;set;} }
 public class RegistrationBatch { public string batchId {get;set;} public RegistrationFile[] missions {get;set;} }
 class NewMission {
  public string label, id, hash, directory, localFile, state;
  public int points, bytes;
  public object Summary(){return new{label=label,folder=id,name=id+".kmz",path=id+"\\"+id+".kmz",hash=hash,points=points,bytes=bytes,state=state};}
 }
 static string FullKmzName(dynamic f){
  if(f.IsFolder)return null;
  string name=(string)f.Name;
  try{string full=f.ExtendedProperty("System.FileName") as string;if(!String.IsNullOrEmpty(full))name=full;}catch{}
  if(!name.EndsWith(".kmz",StringComparison.OrdinalIgnoreCase)){
   try{if(!String.Equals((string)f.ExtendedProperty("System.FileExtension"),".kmz",StringComparison.OrdinalIgnoreCase))return null;}catch{return null;}
   name+=".kmz";
  }
  return name;
 }
 // Only learn the file naming convention from a complete existing, simple mission.
 // Do not guess new naming or reproduce unknown management files.
 static string RegistrationFormat(dynamic waypoint){
  string selected=null;
  foreach(dynamic sub in waypoint.Items()){
   if(!sub.IsFolder)continue;
   string name=(string)sub.Name,form=null;
   Guid g;
   if(Guid.TryParseExact(name,"D",out g))form="D";
   else if(Guid.TryParseExact(name,"N",out g))form="N";
   else continue;
   if(name==name.ToUpperInvariant())form+="U";else if(name==name.ToLowerInvariant())form+="L";else continue;
   int children=0,matched=0;
   foreach(dynamic f in sub.GetFolder.Items()){
    children++;
    string fn=FullKmzName(f);
    if(fn!=null&&String.Equals(Path.GetFileNameWithoutExtension(fn),name,StringComparison.Ordinal)&&String.Equals(Path.GetExtension(fn),".kmz",StringComparison.Ordinal))matched++;
   }
   if(children!=1||matched!=1)continue;
   if(selected!=null&&selected!=form)throw new Exception("임무 폴더 식별번호 규칙이 서로 다릅니다. 기존 임무 구조 확인 필요");
   selected=form;
  }
  if(selected==null)throw new Exception("기존 임무에서 같은 이름의 UUID 폴더/KMZ 1개 구조를 확인할 수 없습니다. DJI Fly 원본 임무 한 개 필요");
  return selected;
 }
 static string NewRegistrationId(string format){
  string id=Guid.NewGuid().ToString(format.Substring(0,1));
  return format.EndsWith("U",StringComparison.Ordinal)?id.ToUpperInvariant():id.ToLowerInvariant();
 }
 static bool EntryExists(dynamic folder,string name){
  foreach(dynamic x in folder.Items())if(String.Equals((string)x.Name,name,StringComparison.OrdinalIgnoreCase))return true;
  return false;
 }
 static System.Xml.XmlDocument ReadRegistrationXml(System.IO.Compression.ZipArchiveEntry entry){
  if(entry==null||entry.Length<1||entry.Length>12582912)throw new Exception("KMZ XML 크기 오류");
  var options=new System.Xml.XmlReaderSettings{DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=12582912};
  var doc=new System.Xml.XmlDocument();doc.XmlResolver=null;
  using(var stream=entry.Open())using(var reader=System.Xml.XmlReader.Create(stream,options))doc.Load(reader);
  if(doc.DocumentElement==null||doc.DocumentElement.LocalName!="kml"||doc.DocumentElement.NamespaceURI!="http://www.opengis.net/kml/2.2")throw new Exception("KMZ KML 문서 오류");
  return doc;
 }
 static int ValidateRegistrationKmz(byte[] bytes){
  if(bytes==null||bytes.Length<22||bytes.Length>4194304||bytes[0]!=80||bytes[1]!=75||bytes[2]!=3||bytes[3]!=4)throw new Exception("KMZ 파일 형식 또는 크기 오류");
  using(var stream=new MemoryStream(bytes,false))
  using(var zip=new System.IO.Compression.ZipArchive(stream,System.IO.Compression.ZipArchiveMode.Read)){
   if(zip.Entries.Count!=2)throw new Exception("TSD 인식시험용 KMZ 두 문서 구조만 지원");
   var tpl=ReadRegistrationXml(zip.GetEntry("wpmz/template.kml"));
   var wp=ReadRegistrationXml(zip.GetEntry("wpmz/waylines.wpml"));
   var folders=wp.SelectNodes("//*[local-name()='Folder']");
   if(folders.Count!=1)throw new Exception("단일 wayline만 지원");
   var folder=folders[0];
   var height=folder.SelectSingleNode("./*[local-name()='executeHeightMode']");
   if(height==null||height.InnerText!="relativeToStartPoint")throw new Exception("상대고도 임무만 지원");
   var points=folder.SelectNodes("./*[local-name()='Placemark']");
   if(points.Count<2||points.Count>200)throw new Exception("한 KMZ에 2~200개 지점 필요");
   for(int i=0;i<points.Count;i++){
    var index=points[i].SelectSingleNode("./*[local-name()='index']");
    if(index==null||index.InnerText!=i.ToString(System.Globalization.CultureInfo.InvariantCulture))throw new Exception("WP 순서 오류");
   }
   foreach(var d in new[]{tpl,wp}){
    var config=d.SelectNodes("//*[local-name()='missionConfig']");
    if(config.Count!=1)throw new Exception("임무 설정 오류");
   }
   return points.Count;
  }
 }
 static object Register(dynamic shell,dynamic waypoint,string deviceName,RegistrationBatch batch){
  Guid requestId;
  if(batch==null||!Guid.TryParseExact(batch.batchId,"D",out requestId)||batch.missions==null||batch.missions.Length<1||batch.missions.Length>RegistrationLimit)throw new Exception("신규 등록 요청 형식/개수 오류");
  string format=RegistrationFormat(waypoint);
  // Complete validation and local preparation before the first USB write.
  string root=Path.Combine(dir,"Registrations",requestId.ToString("D"));
  if(Directory.Exists(root))throw new Exception("이미 사용된 등록 요청입니다. 기존 등록 기록과 조종기 목록을 확인하세요. "+root);
  var pending=new List<NewMission>();var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
  var data=new List<byte[]>();
  foreach(var m in batch.missions){
   if(m==null||String.IsNullOrEmpty(m.label)||m.label.Length>180||m.label.IndexOfAny(new[]{'\r','\n','\0'})>=0||String.IsNullOrEmpty(m.kmz)||m.kmz.Length>5592412)throw new Exception("임무 이름 또는 파일 크기 오류");
   byte[] b=Convert.FromBase64String(m.kmz);
   int points=ValidateRegistrationKmz(b);
   string uid;
   do{uid=NewRegistrationId(format);}while(!names.Add(uid)||EntryExists(waypoint,uid));
   var folder=Path.Combine(root,uid);
   pending.Add(new NewMission{label=m.label,id=uid,directory=folder,localFile=Path.Combine(folder,uid+".kmz"),state="pending",hash=Digest(b),points=points,bytes=b.Length});data.Add(b);
  }
  if(MessageBox.Show("선택 조종기: "+deviceName+"\n신규 임무 "+pending.Count+"개를 저장합니다.\n기존 임무는 변경하지 않습니다. DJI Fly 인식/실제 비행 미검증.\n완료 전 USB 케이블을 유지하세요.","TSD 신규 임무 등록",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)throw new Exception("신규 등록 취소");
  Directory.CreateDirectory(root);
  string journal=Path.Combine(root,"registration.json");
  Action<string> save=delegate(string error){
   var entries=new List<object>();foreach(var item in pending)entries.Add(item.Summary());
   File.WriteAllText(journal,json.Serialize(new{batchId=batch.batchId,device=deviceName,format=format,missions=entries,error=error,recognitionVerified=false}),Encoding.UTF8);
  };
  foreach(var item in pending){Directory.CreateDirectory(item.directory);File.WriteAllBytes(item.localFile,data[pending.IndexOf(item)]);if(Digest(File.ReadAllBytes(item.localFile))!=item.hash)throw new Exception("로컬 준비 파일 검증 실패");}
  save(null);
  string failure=null;
  try{
   foreach(var item in pending){
    if(EntryExists(waypoint,item.id))throw new Exception("신규 폴더명 충돌 · 덮어쓰기 없이 중단");
    item.state="copying";save(null);
    // Copy the newly-created directory as a whole, retaining identical folder and KMZ stem.
    // No Delete, Move or existing file target is used. Explorer may show an MTP dialog.
    waypoint.CopyHere(item.directory,0);
    bool found=false;
    for(int n=0;n<80&&!found;n++){
     Thread.Sleep(350);
     dynamic target=Child(waypoint,item.id);if(target==null)continue;
     foreach(dynamic f in target.Items()){
      if(!String.Equals(FullKmzName(f),item.id+".kmz",StringComparison.Ordinal)||Convert.ToInt64(f.Size)!=item.bytes)continue;
      if(Digest(ReadSlot(shell,f,item.id+".kmz"))!=item.hash)throw new Exception("신규 KMZ 재조회 SHA-256 불일치");
      found=true;break;
     }
    }
    if(!found)throw new Exception("신규 폴더/KMZ 복사 결과 미확인");
    item.state="verified";save(null);
   }
  }catch(Exception e){failure=e.Message;foreach(var item in pending)if(item.state=="copying")item.state="unconfirmed";try{save(failure);}catch{}}
  int verified=0;var result=new List<object>();foreach(var item in pending){if(item.state=="verified")verified++;result.Add(item.Summary());}
  // Partial results are durable; never retry or delete remotely without user review.
  return new{ok=failure==null&&verified==pending.Count,verified=verified==pending.Count,verifiedCount=verified,requestedCount=pending.Count,missions=result,error=failure,journal=journal,recognitionVerified=false};
 }

 static object Scan(string key,string target,byte[] input,string expected,RegistrationBatch batch=null){
  dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
  try{
   var items=new Dictionary<string,object>();var names=new Dictionary<string,string>();
   foreach(dynamic i in shell.NameSpace(17).Items()){
    string name=(string)i.Name;
    if(!i.IsFolder||i.IsFileSystem||!System.Text.RegularExpressions.Regex.IsMatch(name,@"DJI|Android|\bRC[ _-]?(2|Pro)\b",System.Text.RegularExpressions.RegexOptions.IgnoreCase))continue;
    string k=Hash(name);
    if(items.ContainsKey(k))throw new Exception("이름이 같은 장치가 있습니다. 한 대만 연결하세요.");
    items[k]=i;names[k]=name;
   }
   if(key==null){
    var devices=new List<object>();
    foreach(var pair in names)devices.Add(new{serial=pair.Key,model=pair.Value,state="device"});
    return new{ok=true,service="tsd-device-bridge",version="3.0",exchange=true,registerBatch=true,registrationMax=RegistrationLimit,ready=true,transport="Windows MTP",devices=devices,transferEnabled=false};
   }
   if(!items.ContainsKey(key))throw new Exception("조종기 연결을 다시 확인하세요.");
   dynamic dev=items[key],root=dev.GetFolder,folder=null;
   foreach(string n in new[]{"Internal shared storage","Internal storage","내부 공유 저장용량","내부 공유 저장소","내부 저장소","기기 저장공간"}){
    folder=Child(root,n);if(folder!=null)break;
   }
   if(folder==null)throw new Exception("내부 저장소를 열 수 없습니다. 잠금 해제와 USB 파일 전송을 확인하세요.");
   foreach(string n in new[]{"Android","data","dji.go.v5","files","waypoint"}){
    folder=Child(folder,n);if(folder==null)throw new Exception("DJI Fly 폴더 접근 불가 · "+n+" · 임무 저장 여부와 MTP 접근 권한을 확인하세요.");
   }
   if(batch!=null)return Register(shell,folder,names[key],batch);
   var files=new List<object>();
   foreach(dynamic sub in folder.Items()){
    if(!sub.IsFolder)continue;
    foreach(dynamic f in sub.GetFolder.Items()){
     if(f.IsFolder)continue;
     string name=(string)f.Name;
     try{string full=f.ExtendedProperty("System.FileName") as string;if(!String.IsNullOrEmpty(full))name=full;}catch{}
     if(!name.EndsWith(".kmz",StringComparison.OrdinalIgnoreCase)){
      try{if(!String.Equals((string)f.ExtendedProperty("System.FileExtension"),".kmz",StringComparison.OrdinalIgnoreCase))continue;}catch{continue;}
      name+=".kmz";
     }
     long size=0;try{size=Convert.ToInt64(f.Size);}catch{}
     if(target==(string)sub.Name+"\\"+name)return Exchange(shell,sub,f,name,target,input,expected);
     files.Add(new{name=name,path=(string)sub.Name+"\\"+name,size=size});
    }
   }
   if(target!=null)throw new Exception("대상 임무 없음");
   return new{ok=true,missions=files};
  }finally{Marshal.FinalReleaseComObject(shell);}
 }
 static void Serve(TcpClient client){
  client.ReceiveTimeout=3000;client.SendTimeout=3000;
  using(var ns=client.GetStream()){
   var data=new StringBuilder();var until=DateTime.UtcNow.AddSeconds(4);
   while(data.Length<8192&&DateTime.UtcNow<until){int c=ns.ReadByte();if(c<0)return;data.Append((char)c);if(c==10&&data.ToString().EndsWith("\r\n\r\n"))break;}
   string[] lines=data.ToString().Split(new[]{"\r\n"},StringSplitOptions.None),req=lines[0].Split(' ');
   if(req.Length!=3||!data.ToString().EndsWith("\r\n\r\n"))return;
   var headers=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
   foreach(string l in lines){int t=l.IndexOf(':');if(t>0)headers.Add(l.Substring(0,t),l.Substring(t+1).Trim());}
   if(!headers.ContainsKey("Host")||headers["Host"]!="127.0.0.1:17384" )return;
   if(!headers.ContainsKey("Origin")||headers["Origin"]!=origin)return;
   string source=origin;
   var url=new Uri("http://127.0.0.1:17384"+req[1]);string path=url.AbsolutePath;
   bool io=path=="/api/v2/file",register=path=="/api/v3/register";if(!io&&!register&&path!="/api/v1/status"&&path!="/api/v1/missions")return;
   string body="";
   if((req[0]=="GET"&&!register)||((io||register)&&req[0]=="POST")){
    try{
     string key=path=="/api/v1/status"?null:System.Web.HttpUtility.ParseQueryString(url.Query)["device_id"];
     if(path=="/api/v1/missions"&&String.IsNullOrEmpty(key))return;
     var q=System.Web.HttpUtility.ParseQueryString(url.Query);
     if(io&&(String.IsNullOrEmpty(key)||String.IsNullOrEmpty(q["slot"])))return;
     if(register&&String.IsNullOrEmpty(key))return;
     byte[] input=null;
     if(req[0]=="POST"){
      int len=int.Parse(headers["Content-Length"]);if(len<22||len>(register?RegistrationBodyLimit:4194304)||headers["Content-Type"]!=(register?"application/json":"application/octet-stream"))return;
      if(register)client.ReceiveTimeout=30000;
      input=new byte[len];int pos=0;while(pos<len){int r=ns.Read(input,pos,len-pos);if(r<=0)return;pos+=r;}
     }
     json.MaxJsonLength=RegistrationBodyLimit;
     RegistrationBatch batch=null;
     if(register)batch=json.Deserialize<RegistrationBatch>(new UTF8Encoding(false,true).GetString(input));
     if(register&&batch==null)throw new Exception("신규 등록 요청 없음");
     body=json.Serialize(Scan(key,io?q["slot"]:null,register?null:input,q["hash"],batch));
    }catch(Exception e){body=json.Serialize(new{ok=false,error=e.Message});}
   }else if(req[0]!="OPTIONS")return;
   byte[] bytes=Encoding.UTF8.GetBytes(body);
   byte[] head=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nAccess-Control-Allow-Origin: "+source+"\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "+bytes.Length+"\r\n\r\n");
   ns.Write(head,0,head.Length);ns.Write(bytes,0,bytes.Length);
  }
 }
 static void Listen(){
  int count=0;while(true){try{using(var c=listener.AcceptTcpClient())Serve(c);}catch(ObjectDisposedException){return;}catch(Exception){if(!listener.Server.IsBound)return;}
   if(++count%20==0)GC.Collect();
  }
 }
 [STAThread] static void Main(string[] args){
  Application.EnableVisualStyles();
  try{
   if(args.Length>0&&args[0]=="install"){
    if(MessageBox.Show("현재 사용자에게 설치하고 Windows 로그인 시 자동 실행할까요?\nTSD 홈페이지가 USB 장치 및 임무를 읽고 승인 시 신규 임무 등록 또는 원본 백업 후 파일을 교체합니다.\n저장 위치 "+dir,"TSD 조종기 연결",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
    Directory.CreateDirectory(dir);File.Copy(Application.ExecutablePath,exe,true);
    using(var k=Registry.CurrentUser.CreateSubKey(run))k.SetValue(id,"\""+exe+"\"");
    System.Diagnostics.Process.Start(exe);return;
   }
   listener=new TcpListener(IPAddress.Loopback,17384);listener.Start();
   var worker=new Thread(Listen);worker.SetApartmentState(ApartmentState.STA);worker.IsBackground=true;worker.Start();
   using(var icon=new NotifyIcon()){
    icon.Text="TSD 조종기 연결 v3";icon.Icon=SystemIcons.Information;
    var menu=new ContextMenuStrip();
    menu.Items.Add("맵핑 홈페이지",null,delegate{System.Diagnostics.Process.Start(origin+"/TSD-FPV/tsd-universal-mission-planner.html");});
    menu.Items.Add("자동 시작 해제 후 종료",null,delegate{using(var k=Registry.CurrentUser.CreateSubKey(run))k.DeleteValue(id,false);Application.Exit();});
    menu.Items.Add("종료",null,delegate{Application.Exit();});
    icon.ContextMenuStrip=menu;icon.Visible=true;icon.ShowBalloonTip(4000,"TSD","조종기 연결 준비 완료",ToolTipIcon.Info);
    Application.Run();icon.Visible=false;
   }
  }catch(Exception e){MessageBox.Show(e.Message+"\n기존 연결 프로그램이 실행 중이면 먼저 종료하세요.","TSD 연결 오류");}
 }
}