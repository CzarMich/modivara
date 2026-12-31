using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
namespace Modeller.Application;

public static class OrganisationMail
{
    private static string Env(string key) => Environment.GetEnvironmentVariable(key) ?? "";
    public static bool Configured => Env("PLATFORM_SMTP_HOST") != "" && Env("PLATFORM_SMTP_FROM") != "" && Uri.TryCreate(Env("GOVERNANCE_BROWSER_ORIGIN"),UriKind.Absolute,out var origin) && origin.Scheme=="https";
    private static byte[] Key()
    {
        var path = Env("ORGANISATION_MAIL_ENCRYPTION_KEY_FILE");
        if (!Path.IsPathFullyQualified(path)) throw new InvalidOperationException("Organisation invitation mail encryption is not configured.");
        var key = File.ReadAllBytes(path);
        if (key.Length != 32) throw new InvalidOperationException("Organisation invitation mail key must be 32 bytes.");
        return key;
    }
    public static bool CanQueueInvitation { get { if (!Configured) return false; try { _ = Key(); return true; } catch { return false; } } }
    internal static string Protect(string token)
    {
        var nonce=RandomNumberGenerator.GetBytes(12);var bytes=Encoding.UTF8.GetBytes(token);var cipher=new byte[bytes.Length];var tag=new byte[16];
        using var aes=new AesGcm(Key(),16);aes.Encrypt(nonce,bytes,cipher,tag,Encoding.UTF8.GetBytes("modivara-organisation-invitation"));
        return Convert.ToBase64String(nonce.Concat(tag).Concat(cipher).ToArray());
    }
    private static string Unprotect(string value)
    {
        var bytes=Convert.FromBase64String(value);if(bytes.Length<29)throw new InvalidOperationException("Invalid invitation ciphertext.");
        var output=new byte[bytes.Length-28];using var aes=new AesGcm(Key(),16);aes.Decrypt(bytes.AsSpan(0,12),bytes.AsSpan(28),bytes.AsSpan(12,16),output,Encoding.UTF8.GetBytes("modivara-organisation-invitation"));return Encoding.UTF8.GetString(output);
    }
    public static async Task Send(JsonObject notice,CancellationToken cancellation)
    {
        if(!Configured)throw new InvalidOperationException("Platform mail is not configured.");
        var origin=Env("GOVERNANCE_BROWSER_ORIGIN").TrimEnd('/');
        var onboarding=notice["kind"]!.GetValue<string>()=="organisation-invitation";
        var invitation=onboarding||notice["kind"]!.GetValue<string>()=="invitation";
        var link=origin+"/chat/organisations/"+(invitation?"#invite="+Unprotect(notice["protectedToken"]!.GetValue<string>()):"");
        using var mail=new MailMessage(new MailAddress(Env("PLATFORM_SMTP_FROM"),"Modivara"),new MailAddress(notice["recipient"]!.GetValue<string>()));
        mail.Subject=onboarding?"Set up your organisation on Modivara":invitation?"You have been invited to a Modivara organisation":"New Modivara organisation join request";
        mail.Body=onboarding?"The platform owner invited you to set up "+notice["organisationName"]!.GetValue<string>()+" on Modivara. Create your Keycloak account using this email address and verify your email. Accepting this invitation then creates the organisation and makes you its first organisation administrator. Already registered? Sign in with the same address. The platform owner receives no membership or workspace access. This invitation expires after seven days.\n\n"+link:invitation?"An organisation administrator invited this email address. Create your Keycloak account using this email address and verify your email, then accept the invitation to join. Already registered? Sign in with the same address. The invitation expires after seven days.\n\n"+link:"A verified user requested to join your organisation. Review the request and assign an organisation role in Modivara.\n\n"+link;
        mail.Headers.Add("X-Modivara-Notification",notice["id"]!.GetValue<string>());
        using var smtp=new SmtpClient(Env("PLATFORM_SMTP_HOST"),int.TryParse(Env("PLATFORM_SMTP_PORT"),out var port)?port:587){EnableSsl=true,Timeout=20000};
        if(Env("PLATFORM_SMTP_USERNAME")!=""){
            var passwordFile=Env("PLATFORM_SMTP_PASSWORD_FILE");
            if(!Path.IsPathFullyQualified(passwordFile))throw new InvalidOperationException("SMTP credentials are not configured.");
            smtp.Credentials=new NetworkCredential(Env("PLATFORM_SMTP_USERNAME"),File.ReadAllText(passwordFile).TrimEnd('\r','\n'));
        }
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        await smtp.SendMailAsync(mail,timeout.Token);
    }
}
