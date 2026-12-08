/**
 * Prvi primer — pokrenite ga sa F5 (ili Vim komandom :run).
 *
 * Program namerno ispisuje srpska slova: ako se u panelu Izlaz vide
 * kao "?" ili "Ä‡", problem je u kodiranju (VimKod zato pokreće Javu
 * sa -Dstdout.encoding=UTF-8, vidi src/main/java-toolchain.js).
 */
public class Zdravo {

    public static void main(String[] args) {
        String ime = "Đorđe";
        System.out.println("Zdravo, " + ime + "! Dobrodošli na vežbe iz Razvoja softvera.");

        for (int korak = 1; korak <= 3; korak++) {
            System.out.println(korak + ". korak: čćžšđ ČĆŽŠĐ");
        }
    }
}
