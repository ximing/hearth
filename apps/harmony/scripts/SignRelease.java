import com.ohos.hapsigntool.HapSignTool;
import java.nio.file.Files;
import java.nio.file.Path;

// Keep passwords out of process arguments, build-profile.json5 and source control.
class SignRelease {
  public static void main(String[] args) throws Exception {
    if (args.length != 3) throw new IllegalArgumentException("directory, input and output required");
    Path dir = Path.of(args[0]);
    String pass = Files.readString(dir.resolve(".p12-pass")).strip();
    if (pass.isEmpty()) throw new IllegalArgumentException("Empty passphrase");
    HapSignTool.main(new String[]{
      "sign-app", "-mode", "localSign", "-keyAlias", "hearth-release",
      "-keystoreFile", dir.resolve("hearth-release.p12").toString(),
      "-appCertFile", dir.resolve("hearth-release-chain.cer").toString(),
      "-profileFile", dir.resolve("HearthHarmonyRelease.p7b").toString(),
      "-inFile", args[1], "-outFile", args[2],
      "-signAlg", "SHA256withECDSA", "-compatibleVersion", "20",
      "-signCode", args[1].endsWith(".hap") ? "1" : "0",
      "-keystorePwd", pass, "-keyPwd", pass
    });
  }
}
