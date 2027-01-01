using System.Text.Json.Nodes;
using System.Xml;
using System.Xml.Linq;
using System.Xml.Schema;
namespace Modeller.Application;
internal static class OetSchema
{
    private static readonly Lazy<XmlSchemaSet> Schema = new(() => Load("Modeller.OetSchema"));
    private static readonly Lazy<XmlSchemaSet> DesignerSchema = new(() => Load("Modeller.DesignerOetSchema"));
    private static XmlSchemaSet Load(string resource) {
        var set = new XmlSchemaSet { XmlResolver = null };
        using var stream = typeof(OetSchema).Assembly.GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException("Bundled OET schema missing.");
        using var reader = XmlReader.Create(stream, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
        set.Add("openEHR/v1/Template", reader); set.Compile(); return set;
    }
    internal static void Validate(XDocument document, JsonArray findings)
    {
        var strictErrors=0;
        document.Validate(Schema.Value, (_,_)=>strictErrors++);
        if(strictErrors==0)return;
        var compatible=true;
        document.Validate(DesignerSchema.Value, (sender, error) => {
            compatible=false;
            if (findings.Count >= 100) return;
            var element = sender as XElement ?? (sender as XAttribute)?.Parent;
            var location = element is null ? "/template" : "/" + string.Join("/", element.AncestorsAndSelf().Reverse().Select(e => e.Name.LocalName));
            var message = error.Message.Length > 800 ? error.Message[..800] : error.Message;
            DocumentProfiles.Add(findings, "OET_SCHEMA_INVALID", location, message);
        });
        if(compatible)DocumentProfiles.Add(findings,"OET_DESIGNER_OPTIONAL_EVENT_OFFSET","/template","Accepted the separately pinned Designer compatibility schema: omitted event offset/width is unset, not zero. The unchanged published schema does not accept this form.",true);
    }
}
