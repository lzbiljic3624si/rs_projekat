import java.util.ArrayList;
import java.util.List;

/**
 * Primer sa greškama koje JS linter NE MOŽE da nađe — za njih treba
 * znanje o TIPOVIMA, a to ima samo pravi kompajler.
 *
 * 1. Otvorite fajl: panel Problemi je prazan (JS linter ne vidi problem).
 * 2. Sačuvajte sa :w (ili Ctrl+S): javac javlja greške i upozorenja
 *    (oznaka "javac" u panelu Problemi).
 */
public class KompajlerskeGreske {

    public static void main(String[] args) {
        int broj = "pet";                        // nekompatibilni tipovi
        System.out.println(nepoznataPromenljiva); // nepoznat simbol
        List lista = new ArrayList();            // "sirov" tip -> upozorenje [rawtypes]
        lista.add("tekst");                      // upozorenje [unchecked]
        ispisi();                                // nestatička metoda iz statičke main
        System.out.println(broj);
    }

    void ispisi() {
        System.out.println("Pozdrav iz objekta");
    }
}
