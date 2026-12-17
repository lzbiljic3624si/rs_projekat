public class Main {
    static int prebrojParne(int[] brojevi) {
        // TODO: Prebroj elemente deljive sa 2.
        return 0;
    }

    public static void main(String[] args) {
        proveri(2, prebrojParne(new int[] {1, 2, 3, 4}));
        proveri(3, prebrojParne(new int[] {-4, -1, 0, 2}));
        proveri(0, prebrojParne(new int[] {}));
        System.out.println("Sve provere su prosle.");
    }

    private static void proveri(int ocekivano, int dobijeno) {
        if (ocekivano != dobijeno) {
            throw new AssertionError("Ocekivano " + ocekivano + ", dobijeno " + dobijeno);
        }
    }
}
