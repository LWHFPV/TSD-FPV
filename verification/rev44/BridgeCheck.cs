using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Collections.Generic;

public class FakeFolder {
 public object[] Data;
 public object[] Items(){return Data;}
 public FakeFolder(params object[] data){Data=data;}
}
public class FakeItem {
 public bool IsFolder{get;set;}
 public string Name{get;set;}
 public FakeFolder GetFolder{get;set;}
 public object ExtendedProperty(string name){return name=="System.FileName"?Name:".kmz";}
 public FakeItem(string name,FakeFolder folder=null){Name=name;GetFolder=folder;IsFolder=folder!=null;}
}
public class BridgeCheck {
 static object Call(string method,params object[] args){
  return typeof(TSD).GetMethod(method,BindingFlags.NonPublic|BindingFlags.Static).Invoke(null,args);
 }
 static void Check(bool x,string context){if(!x)throw new Exception(context);}
 static void Reject(string name,Action f){try{f();}catch(TargetInvocationException){return;}throw new Exception("Expected rejection: "+name);}
 static byte[] Kmz(int count,bool invalid=false){
  var data=new MemoryStream();
  using(var z=new ZipArchive(data,ZipArchiveMode.Create,true)){
   string header="<kml xmlns='http://www.opengis.net/kml/2.2' xmlns:wpml='http://www.uav.com/wpmz/1.0.2'><Document><wpml:missionConfig/>";
   using(var w=new StreamWriter(z.CreateEntry("wpmz/template.kml").Open()))w.Write(header+"</Document></kml>");
   using(var w=new StreamWriter(z.CreateEntry("wpmz/waylines.wpml").Open())){
    w.Write(header+"<Folder><wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>");
    for(int i=0;i<count;i++)w.Write("<Placemark><wpml:index>"+(invalid?0:i)+"</wpml:index></Placemark>");
    w.Write("</Folder></Document></kml>");
   }
  }
  return data.ToArray();
 }
 public static void Main(){
  string a="12345678-1234-1234-abcd-123456789abc",b="ABCD567812341234ABCD123456789ABC";
  var f=new FakeFolder(new FakeItem(a,new FakeFolder(new FakeItem(a+".kmz"))));
  Check((string)Call("RegistrationFormat",f)=="DL","UUID hyphen lower");
  var g=new FakeFolder(new FakeItem(b,new FakeFolder(new FakeItem(b+".kmz"))));
  Check((string)Call("RegistrationFormat",g)=="NU","UUID compact upper");
  Reject("mismatched name",()=>Call("RegistrationFormat",new FakeFolder(new FakeItem(a,new FakeFolder(new FakeItem(b+".kmz"))))));
  Reject("unknown metadata",()=>Call("RegistrationFormat",new FakeFolder(new FakeItem(a,new FakeFolder(new FakeItem(a+".kmz"),new FakeItem("metadata"))))));
  Reject("mixed format",()=>Call("RegistrationFormat",new FakeFolder(f.Data[0],g.Data[0])));
  Check((bool)Call("EntryExists",f,a.ToUpperInvariant()),"case insensitive conflict");
  var ids=new HashSet<string>();for(int i=0;i<100;i++){string id=(string)Call("NewRegistrationId","DL");Guid parsed;Check(Guid.TryParseExact(id,"D",out parsed)&&id==id.ToLowerInvariant()&&ids.Add(id),"unique IDs");}
  Check((int)Call("ValidateRegistrationKmz",Kmz(2))==2,"2 WPs");
  Check((int)Call("ValidateRegistrationKmz",Kmz(200))==200,"200 WPs");
  Reject("201",()=>Call("ValidateRegistrationKmz",Kmz(201)));
  Reject("index",()=>Call("ValidateRegistrationKmz",Kmz(3,true)));
  Console.WriteLine("Windows C# compile and bridge naming/KMZ validation checks PASS");
 }
}
